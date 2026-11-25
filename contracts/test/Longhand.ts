import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { network } from "hardhat";
import { generatePqcKeypair, pqcSign, pqcVerify } from "@qorechain/sdk";
import { bytesToHex, getAddress, hexToBytes, type Hex } from "viem";

const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02";
const CHAIN_ID = "qorechain-diana";

describe("Longhand", async () => {
  // Hardhat's simulated network has no ML-DSA-87 precompile, so a mock is
  // placed at both precompile addresses. It only accepts signatures that the
  // real ML-DSA-87 library verified first (see sign() below).
  const { viem, provider } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [deployer, alice, bob, mallory] = await viem.getWalletClients();

  const aliceKey = generatePqcKeypair();
  const malloryKey = generatePqcKeypair();

  let verifyMock: Awaited<ReturnType<typeof viem.getContractAt<"MockQorePQC">>>;
  let statusMock: Awaited<ReturnType<typeof viem.getContractAt<"MockQorePQC">>>;

  before(async () => {
    const template = await viem.deployContract("MockQorePQC");
    const code = await publicClient.getCode({ address: template.address });
    for (const addr of [PQC_VERIFY, PQC_KEY_STATUS]) {
      await provider.request({ method: "hardhat_setCode", params: [addr, code] });
    }
    verifyMock = await viem.getContractAt("MockQorePQC", PQC_VERIFY);
    statusMock = await viem.getContractAt("MockQorePQC", PQC_KEY_STATUS);
    // Alice and Mallory registered ML-DSA-87 keys (algorithm 1). Bob has none.
    await statusMock.write.setKey([alice.account.address, 1, bytesToHex(aliceKey.publicKey)]);
    await statusMock.write.setKey([mallory.account.address, 1, bytesToHex(malloryKey.publicKey)]);
  });

  /** Sign like QoreX does, then teach the mock only what the real library accepts. */
  async function sign(book: { read: any }, key: typeof aliceKey, signer: Hex, recipient: Hex, note: string, serial: bigint, registeredPub: Uint8Array) {
    const signed = hexToBytes(await book.read.signBytes([signer, recipient, note, serial]));
    const sig = pqcSign(key.secretKey, signed);
    if (pqcVerify(registeredPub, signed, sig)) {
      await verifyMock.write.setValid([bytesToHex(registeredPub), bytesToHex(sig), bytesToHex(signed)]);
    }
    return bytesToHex(sig);
  }

  async function freshBook() {
    return viem.deployContract("Longhand", [CHAIN_ID]);
  }

  it("builds the exact text the signer approves in QoreX", async () => {
    const book = await freshBook();
    const a = alice.account.address.toLowerCase();
    const b = bob.account.address.toLowerCase();
    const text = await book.read.autographText([alice.account.address, bob.account.address, "For Bob, see you after Q-Day", 7n]);
    assert.equal(
      text,
      `Longhand autograph\nto: ${b}\nfrom: ${a}\nnote: For Bob, see you after Q-Day\nbook: ${book.address.toLowerCase()}\nserial: 7`,
    );
    const signed = await book.read.signBytes([alice.account.address, bob.account.address, "For Bob, see you after Q-Day", 7n]);
    assert.equal(new TextDecoder().decode(hexToBytes(signed)), `qorechain-msg-v1|${CHAIN_ID}|${text}`);
  });

  it("presses a genuine autograph and records it for both people", async () => {
    const book = await freshBook();
    const note = "To Bob, in the post-quantum hand";
    const sig = await sign(book, aliceKey, alice.account.address, bob.account.address, note, 1n, aliceKey.publicKey);
    assert.equal(await book.read.check([alice.account.address, bob.account.address, note, 1n, sig]), true);

    await viem.assertions.emitWithArgs(
      book.write.press([alice.account.address, bob.account.address, note, 1n, sig], { account: bob.account }),
      book,
      "Pressed",
      [0n, getAddress(alice.account.address), getAddress(bob.account.address), 1n, note, sig],
    );
    const entry = await book.read.autograph([0n]);
    assert.equal(entry.signer, getAddress(alice.account.address));
    assert.equal(entry.recipient, getAddress(bob.account.address));
    assert.equal(entry.note, note);
    assert.equal(await book.read.signatureOf([0n]), sig);
    assert.deepEqual(await book.read.receivedBy([bob.account.address]), [0n]);
    assert.deepEqual(await book.read.givenBy([alice.account.address]), [0n]);
    assert.equal(await book.read.total(), 1n);
  });

  it("lets anyone carry the autograph to the book, since the signature names everyone", async () => {
    const book = await freshBook();
    const sig = await sign(book, aliceKey, alice.account.address, bob.account.address, "Relayed", 2n, aliceKey.publicKey);
    await book.write.press([alice.account.address, bob.account.address, "Relayed", 2n, sig], { account: deployer.account });
    assert.deepEqual(await book.read.receivedBy([bob.account.address]), [0n]);
  });

  it("refuses a forgery: Mallory signs with her own key but claims Alice's name", async () => {
    const book = await freshBook();
    // Mallory's signature is real ML-DSA-87, just not by the key registered for Alice.
    const forged = await sign(book, malloryKey, alice.account.address, bob.account.address, "Totally Alice", 3n, aliceKey.publicKey);
    assert.equal(await book.read.check([alice.account.address, bob.account.address, "Totally Alice", 3n, forged]), false);
    await viem.assertions.revertWithCustomError(
      book.write.press([alice.account.address, bob.account.address, "Totally Alice", 3n, forged]),
      book,
      "NotInTheirHand",
    );
  });

  it("refuses an altered note, a different recipient or a different serial", async () => {
    const book = await freshBook();
    const sig = await sign(book, aliceKey, alice.account.address, bob.account.address, "For Bob", 4n, aliceKey.publicKey);
    const attempts: [Hex, string, bigint][] = [
      [bob.account.address, "For Bob, and 1000 QOR", 4n],
      [mallory.account.address, "For Bob", 4n],
      [bob.account.address, "For Bob", 5n],
    ];
    for (const [recipient, note, serial] of attempts) {
      await viem.assertions.revertWithCustomError(
        book.write.press([alice.account.address, recipient, note, serial, sig]),
        book,
        "NotInTheirHand",
      );
    }
  });

  it("refuses a signature written for another book", async () => {
    const first = await freshBook();
    const second = await freshBook();
    const sig = await sign(first, aliceKey, alice.account.address, bob.account.address, "Only for the first book", 6n, aliceKey.publicKey);
    await first.write.press([alice.account.address, bob.account.address, "Only for the first book", 6n, sig]);
    await viem.assertions.revertWithCustomError(
      second.write.press([alice.account.address, bob.account.address, "Only for the first book", 6n, sig]),
      second,
      "NotInTheirHand",
    );
  });

  it("presses each signed autograph only once", async () => {
    const book = await freshBook();
    const sig = await sign(book, aliceKey, alice.account.address, bob.account.address, "Once", 8n, aliceKey.publicKey);
    await book.write.press([alice.account.address, bob.account.address, "Once", 8n, sig]);
    await viem.assertions.revertWithCustomError(
      book.write.press([alice.account.address, bob.account.address, "Once", 8n, sig]),
      book,
      "AlreadyPressed",
    );
  });

  it("refuses a signer with no post-quantum key on chain", async () => {
    const book = await freshBook();
    const sig = await sign(book, aliceKey, bob.account.address, alice.account.address, "From Bob", 9n, aliceKey.publicKey);
    await viem.assertions.revertWithCustomErrorWithArgs(
      book.write.press([bob.account.address, alice.account.address, "From Bob", 9n, sig]),
      book,
      "NoPostQuantumKey",
      [getAddress(bob.account.address)],
    );
  });

  it("refuses a key registered under another algorithm", async () => {
    const book = await freshBook();
    const other = generatePqcKeypair();
    await statusMock.write.setKey([deployer.account.address, 2, bytesToHex(other.publicKey)]);
    const sig = await sign(book, other, deployer.account.address, bob.account.address, "Wrong algorithm", 10n, other.publicKey);
    await viem.assertions.revertWithCustomErrorWithArgs(
      book.write.press([deployer.account.address, bob.account.address, "Wrong algorithm", 10n, sig]),
      book,
      "UnsupportedAlgorithm",
      [2],
    );
  });

  it("refuses a signature of the wrong length", async () => {
    const book = await freshBook();
    await viem.assertions.revertWithCustomErrorWithArgs(
      book.write.press([alice.account.address, bob.account.address, "Short", 11n, "0x1234"]),
      book,
      "BadSignatureLength",
      [2n],
    );
  });

  it("refuses empty, multi-line or overlong notes", async () => {
    const book = await freshBook();
    for (const note of ["", "line one\nfrom: 0xsomeoneelse", "x".repeat(141)]) {
      await viem.assertions.revertWithCustomError(
        book.read.autographText([alice.account.address, bob.account.address, note, 12n]),
        book,
        "BadNote",
      );
    }
    assert.equal(await book.read.check([alice.account.address, bob.account.address, "a\nb", 12n, `0x${"00".repeat(4627)}`]), false);
  });
});
