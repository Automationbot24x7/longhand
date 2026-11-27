# Longhand

**Autographs, written in the post-quantum hand.**

A classical signature is 64 or 65 bytes. A QoreChain post-quantum signature (ML-DSA-87) is 4,627. Longhand is an autograph book on the QoreChain testnet: a signer writes a short dedication in their QoreX wallet, the book contract checks the ML-DSA-87 signature against the key registered on chain for that signer, and every byte of the signature is drawn as cursive handwriting. A forgery, one changed letter, another recipient, another book or a second press of the same autograph is refused by the chain.

Built for **Build Before Q-Day, the QoreChain Developer Fest** (category: Quantum Pass).

- Live app: https://automationbot24x7.github.io/longhand/ (testnet; needs the QoreX wallet switched to Testnet)
- Video: https://youtu.be/RAfovRq3k7A
- Press office (relay): https://longhand-press.rajeev-bhandari87.workers.dev/office
- Book contract: `0xd4c62baf1c4873aef8937d5a4a792bb43df04adb` on `qorechain-diana` (EVM chain id 9800)

## How it works

1. **The text.** The contract builds one short dedication that names the signer, the recipient, the book and a serial:
   ```
   Longhand autograph
   to: 0x<recipient>
   from: 0x<signer>
   note: <one line, up to 140 bytes>
   book: 0x<this contract>
   serial: <number>
   ```
   The page shows exactly this text, and QoreX shows it again before signing.
2. **The hand.** QoreX `signArbitrary` signs it with the account's secp256k1 key and its ML-DSA-87 key. The ML-DSA-87 part covers `"qorechain-msg-v1|qorechain-diana|" + text`, so it can never be replayed as a transaction, on another chain or in another book. No fee, nothing sent yet.
3. **The check.** `check()` is free (eth_call): the contract reads the signer's registered key with the `pqcKeyStatus` precompile (`0x...0a02`) and verifies the signature with `pqcVerify` (`0x...0a01`). The page runs it before offering to press.
4. **The post.** The signer or the recipient pays 0.25 test QOR of postage with an ordinary QoreX send, hybrid-signed (secp256k1 + ML-DSA-87), with the autograph's fingerprint (`keccak256` of the signed bytes) as the memo.
5. **The press.** The press office (a small Cloudflare Worker, `relay/`) checks the autograph again, finds the postage on chain, confirms it was hybrid-signed (`pqc_hybrid_verify` event), and presses the autograph into the book with its own hybrid-signed native transaction: a `MsgCrossVMCall` from the native lane into the EVM book. The book re-checks the ML-DSA-87 signature on every press, so the office cannot forge anything.
6. **The ink.** Each 4,627-byte signature is stored on chain (as the code of a small data contract) and drawn byte by byte: every byte is one looped letter, so the classical signature is one short word and the post-quantum one fills a page.

## Why a press office

We found three things about the current testnet that shaped the design:

- **QoreX only signs messages it can show in full.** It signs bank sends, staking and message signatures, but refuses `MsgCrossVMCall` ("QoreX cannot show what it does"), and its EVM provider does not send EVM transactions. So the wallet signs the autograph and the postage, and the office sends the cross-VM call.
- **Logs from a native cross-VM call are not served by the EVM JSON-RPC** (and are not in the native transaction's events). A book that kept signatures only in event logs would lose every autograph pressed from the native lane, so the contract stores each signature as data-contract code and serves it with `signatureOf(id)`.
- **`MsgCrossVMCall` validates `source_vm` against the target** even though the chain records the real origin (`native`). Sending `evm` fails with "source and target VM must differ" and `native` fails as an unknown type, so the call is sent with `cosmwasm`, and the chain records it as `native`.

Also useful: the public EVM RPC allows browser origins and caps `eth_getLogs` at 10,000 blocks, while the REST API sends no CORS headers. The app therefore reads everything by id through the EVM RPC.

## Testnet addresses

| What | Address |
|---|---|
| Longhand book (v2, current) | `0xd4c62baf1c4873aef8937d5a4a792bb43df04adb` / `qor16nrzhtcufpe6a7yn04dy57ftks7lqjkmw0g0rr` |
| Deployer | `qor15wn84ske4dyqfj493uuh8uknwklprw4wstxswu` / `0xa3a67aC2d9aB4804Caa58f3973f2d375be11baaE` |
| Press office | `qor1mtv4xzyqzddqr6eqjfs9lfj06mhcwprs56y7x2` |
| Our QoreX wallet (first autograph signed in QoreX, No. 3) | `qor1g38evzhgq5v22vlrym8sc6t3rpx9mk99p0talc` |
| Longhand v1 (retired: kept signatures in logs only) | `0x3570fccfa0242e36f36463e29b3523b4518525b6` |

Transactions worth a look: deploy `0xe54a0a6d1b36662b964d34344add62bfe48f58c4f635204cac05cd901991f2f1`; autograph No. 3 press (hybrid native `MsgCrossVMCall`) `0C5538A1CADE6E4BFF47567EE8C54435DBCF726937853825F6C910B05D99FB96`. In the explorer (https://explore.qore.network) switch the network to Testnet first.

## Repository

| Folder | What |
|---|---|
| `contracts/` | `Longhand.sol`, a mock of the PQC precompiles for local tests, Hardhat tests, deploy, window and live-check scripts. Scaffolded with `create-qorechain-dapp` (hardhat template). |
| `web/` | The app (Vite + React, static, GitHub Pages). Scaffolded with `create-qorechain-dapp` (fullstack-web template). |
| `relay/` | The press office (Cloudflare Worker). |

### Run it

```sh
# contracts: 11 tests, real ML-DSA-87 signatures from the SDK, a mock precompile that accepts only library-verified triples
cd contracts && npm install && npx hardhat test

# web app
cd web && npm install && npm run dev        # VITE_RELAY_URL points at the press office

# press office, locally
cd relay && npm install && npx wrangler dev # needs OFFICE_MNEMONIC in .dev.vars (a testnet-only account)
```

Live scripts (testnet, need a funded testnet account in `contracts/.env`): `scripts/window.ts` (register the ML-DSA-87 key, open an EVM window), `scripts/deploy.ts`, `scripts/live-check.ts` (free check of a genuine, forged and altered autograph; press through the EVM lane and through a native hybrid transaction), `scripts/office-test.ts` (sign, pay postage, press through the office).

## Security notes

- One press per signed text (`pressed[keccak256(signBytes)]`). The serial lets the same people sign the same note again.
- The note is one line (no CR or LF), 1 to 140 bytes, so the text in the wallet cannot be padded with look-alike `from:` or `to:` lines.
- Signatures are bound to the signer, the recipient, the book address and the chain id (the wallet's domain prefix).
- A key registered under another algorithm, a missing key or a signature of the wrong length is refused.
- Data contracts start with a STOP byte, so they can never be called.
- The press office holds a testnet-only key and only presses autographs the chain accepts. Postage must come from the signer or the recipient, carry the right fingerprint and be hybrid-signed.

## Credits

Built during the fest (from 24 November 2026) on QoreChain's kits: `create-qorechain-dapp` (hardhat and fullstack-web templates), `@qorechain/sdk` (accounts, ML-DSA-87 keys, hybrid signing, cross-VM and bank messages), `@qorechain/evm` (chain definition and precompile ABI), the QoreSign message format (`qorechain-msg-v1`) and the QoreX wallet. Also: viem, React, Vite, Hardhat 3, Wrangler, `@scure/base`, and the Google Fonts Fraunces, Inter Tight and JetBrains Mono.

## How AI was used

See [AI_USAGE.md](AI_USAGE.md).

## Licence

MIT, see [LICENSE](LICENSE).
