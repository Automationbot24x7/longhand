// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice QoreChain post-quantum precompiles (IQorePQC). pqcVerify lives at
/// 0x...0a01 and pqcKeyStatus at 0x...0a02. Addresses are written in lowercase
/// on purpose: Solidity rejects the mixed-case form as a bad checksum.
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid);

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey);
}

/// @title Longhand
/// @notice An autograph book where every autograph is written in the
/// post-quantum hand. A signer approves a short, human-readable dedication in
/// the QoreX wallet (message signing, which adds an ML-DSA-87 signature over
/// "qorechain-msg-v1|" + chainId + "|" + text). Anyone may then press it into
/// the book: this contract rebuilds the exact text, looks up the signer's
/// ML-DSA-87 key as registered on chain, and checks the signature with the
/// pqcVerify precompile. A forged, altered or replayed autograph is refused.
/// The full 4,627-byte signature is kept on chain as the code of a small data
/// contract (one CREATE per autograph), so the app can draw it and anyone can
/// re-check it later with {check}. Event logs are not enough: logs emitted by
/// a call that arrives from the native lane (MsgCrossVMCall, the path the QoreX
/// wallet uses) are not served by the EVM JSON-RPC.
contract Longhand {
    IQorePQC internal constant PQC_VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);
    IQorePQC internal constant PQC_KEY_STATUS = IQorePQC(0x0000000000000000000000000000000000000a02);

    /// @notice Algorithm id of ML-DSA-87 in the chain's PQC key registry.
    uint8 public constant ML_DSA_87 = 1;
    uint256 public constant ML_DSA_87_SIGNATURE_LENGTH = 4627;
    /// @notice Longest dedication, in bytes of UTF-8.
    uint256 public constant MAX_NOTE_BYTES = 140;

    struct Autograph {
        address signer;
        address recipient;
        uint64 serial;
        uint64 blockNumber;
        bytes32 signatureHash;
        address signatureData;
        string note;
    }

    /// @notice "qorechain-msg-v1|" + chainId + "|", the domain QoreX puts in
    /// front of every message it signs with ML-DSA-87.
    bytes public signPrefix;
    /// @notice The native chain id the signatures are bound to, e.g. "qorechain-diana".
    string public chainIdText;

    Autograph[] private _book;
    mapping(bytes32 => bool) public pressed;
    mapping(address => uint256[]) private _received;
    mapping(address => uint256[]) private _given;

    event Pressed(
        uint256 indexed id,
        address indexed signer,
        address indexed recipient,
        uint64 serial,
        string note,
        bytes pqSignature
    );

    error NoPostQuantumKey(address signer);
    error UnsupportedAlgorithm(uint8 algorithmId);
    error BadNote();
    error BadSignatureLength(uint256 length);
    error AlreadyPressed();
    error NotInTheirHand();
    error StoreFailed();

    constructor(string memory chainId_) {
        chainIdText = chainId_;
        signPrefix = abi.encodePacked("qorechain-msg-v1|", chainId_, "|");
    }

    // ------------------------------------------------------------------ write

    /// @notice Press a signed autograph into the book. Anyone may call this;
    /// the signature itself names the signer, the recipient and this book.
    /// @return id The autograph's number in the book.
    function press(
        address signer,
        address recipient,
        string calldata note,
        uint64 serial,
        bytes calldata pqSignature
    ) external returns (uint256 id) {
        bytes memory signed = signBytes(signer, recipient, note, serial);
        bytes32 key = keccak256(signed);
        if (pressed[key]) revert AlreadyPressed();
        _verify(signer, signed, pqSignature);

        pressed[key] = true;
        id = _book.length;
        _book.push(
            Autograph({
                signer: signer,
                recipient: recipient,
                serial: serial,
                blockNumber: uint64(block.number),
                signatureHash: keccak256(pqSignature),
                signatureData: _store(pqSignature),
                note: note
            })
        );
        _received[recipient].push(id);
        _given[signer].push(id);
        emit Pressed(id, signer, recipient, serial, note, pqSignature);
    }

    // ------------------------------------------------------------------- read

    /// @notice The text the signer approves in QoreX, without the wallet's domain prefix.
    function autographText(address signer, address recipient, string calldata note, uint64 serial)
        public
        view
        returns (string memory)
    {
        _checkNote(bytes(note));
        return string(
            abi.encodePacked(
                "Longhand autograph\nto: ",
                _hex(recipient),
                "\nfrom: ",
                _hex(signer),
                "\nnote: ",
                note,
                "\nbook: ",
                _hex(address(this)),
                "\nserial: ",
                _dec(serial)
            )
        );
    }

    /// @notice The exact bytes the signer's ML-DSA-87 key signs.
    function signBytes(address signer, address recipient, string calldata note, uint64 serial)
        public
        view
        returns (bytes memory)
    {
        return abi.encodePacked(signPrefix, autographText(signer, recipient, note, serial));
    }

    /// @notice Check an autograph without writing anything (free with eth_call).
    /// Returns false instead of reverting, so a page can show "forged".
    function check(
        address signer,
        address recipient,
        string calldata note,
        uint64 serial,
        bytes calldata pqSignature
    ) external view returns (bool) {
        if (pqSignature.length != ML_DSA_87_SIGNATURE_LENGTH) return false;
        if (!_noteOk(bytes(note))) return false;
        return _genuine(signer, signBytes(signer, recipient, note, serial), pqSignature);
    }

    function total() external view returns (uint256) {
        return _book.length;
    }

    function autograph(uint256 id) external view returns (Autograph memory) {
        return _book[id];
    }

    /// @notice The full ML-DSA-87 signature of an autograph, read back from its data contract.
    function signatureOf(uint256 id) external view returns (bytes memory out) {
        address data = _book[id].signatureData;
        uint256 size = data.code.length;
        if (size <= 1) return out;
        out = new bytes(size - 1);
        assembly {
            extcodecopy(data, add(out, 32), 1, sub(size, 1))
        }
    }

    function receivedBy(address account) external view returns (uint256[] memory) {
        return _received[account];
    }

    function givenBy(address account) external view returns (uint256[] memory) {
        return _given[account];
    }

    // --------------------------------------------------------------- internal

    function _verify(address signer, bytes memory signed, bytes calldata pqSignature) internal view {
        if (pqSignature.length != ML_DSA_87_SIGNATURE_LENGTH) revert BadSignatureLength(pqSignature.length);
        (bool registered, uint8 algorithmId, bytes memory pubkey) = PQC_KEY_STATUS.pqcKeyStatus(signer);
        if (!registered) revert NoPostQuantumKey(signer);
        if (algorithmId != ML_DSA_87) revert UnsupportedAlgorithm(algorithmId);
        if (!PQC_VERIFY.pqcVerify(pubkey, pqSignature, signed)) revert NotInTheirHand();
    }

    /// @dev Deploys `data` as contract code behind a leading STOP byte, so the
    /// data contract can never be called. Init code (12 bytes):
    /// PUSH2 size, DUP1, PUSH1 12, PUSH1 0, CODECOPY, PUSH1 0, RETURN.
    function _store(bytes calldata data) internal returns (address ptr) {
        uint256 size = data.length + 1;
        bytes memory init = abi.encodePacked(
            hex"61", uint16(size), hex"80600c6000396000f3", hex"00", data
        );
        assembly {
            ptr := create(0, add(init, 32), mload(init))
        }
        if (ptr == address(0)) revert StoreFailed();
    }

    function _genuine(address signer, bytes memory signed, bytes calldata pqSignature) internal view returns (bool) {
        (bool registered, uint8 algorithmId, bytes memory pubkey) = PQC_KEY_STATUS.pqcKeyStatus(signer);
        if (!registered || algorithmId != ML_DSA_87) return false;
        return PQC_VERIFY.pqcVerify(pubkey, pqSignature, signed);
    }

    function _checkNote(bytes memory n) internal pure {
        if (!_noteOk(n)) revert BadNote();
    }

    /// @dev One line only, so the text the wallet shows cannot be padded with
    /// look-alike "from:" or "to:" lines.
    function _noteOk(bytes memory n) internal pure returns (bool) {
        if (n.length == 0 || n.length > MAX_NOTE_BYTES) return false;
        for (uint256 i = 0; i < n.length; i++) {
            if (n[i] == 0x0a || n[i] == 0x0d) return false;
        }
        return true;
    }

    function _hex(address a) internal pure returns (bytes memory out) {
        bytes16 digits = "0123456789abcdef";
        out = new bytes(42);
        out[0] = "0";
        out[1] = "x";
        uint160 v = uint160(a);
        for (uint256 i = 41; i > 1; i--) {
            out[i] = digits[v & 0xf];
            v >>= 4;
        }
    }

    function _dec(uint64 v) internal pure returns (bytes memory out) {
        if (v == 0) return "0";
        uint256 len;
        for (uint64 t = v; t != 0; t /= 10) len++;
        out = new bytes(len);
        while (v != 0) {
            out[--len] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
    }
}
