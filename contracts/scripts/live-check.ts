/**
 * Live check on qorechain-diana: sign an autograph with the dev account's
 * registered ML-DSA-87 key (the same bytes QoreX signs), then
 *   1. check() it for free with eth_call, plus a forgery that must fail,
 *   2. press one through a normal EVM transaction,
 *   3. press one through a native, hybrid-signed MsgCrossVMCall (the path the
 *      web app uses through QoreX, so no EVM wallet is needed).
 */
import fs from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { createPublicClient, createWalletClient, encodeFunctionData, http, bytesToHex, hexToBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { qorechainTestnet } from "@qorechain/evm";
import { EthNativeSigner, deriveUnifiedAccount, generatePqcKeypair, getNetwork, msg, pqcSign } from "@qorechain/sdk";

const dep = JSON.parse(fs.readFileSync("deployments/testnet.json", "utf8"));
const abi = JSON.parse(fs.readFileSync("artifacts/contracts/Longhand.sol/Longhand.json", "utf8")).abi;
const book = dep.Longhand as Hex;
const net = getNetwork("testnet");
const acc = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 0);
const friend = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 1);
const transport = http("https://evm-testnet.qore.host");
const pub = createPublicClient({ chain: qorechainTestnet, transport });
const wallet = createWalletClient({ account: privateKeyToAccount(process.env.PRIVATE_KEY as Hex), chain: qorechainTestnet, transport });

const signer = acc.evm as Hex;
const recipient = friend.evm as Hex;
const mode = process.argv[2] ?? "all";

async function signFor(note: string, serial: bigint, key = acc.pqc.secretKey) {
  const bytes = (await pub.readContract({ address: book, abi, functionName: "signBytes", args: [signer, recipient, note, serial] })) as Hex;
  return bytesToHex(pqcSign(key, hexToBytes(bytes)));
}

if (mode === "all" || mode === "check") {
  const note = "First light on diana";
  const sig = await signFor(note, 1n);
  const ok = await pub.readContract({ address: book, abi, functionName: "check", args: [signer, recipient, note, 1n, sig] });
  const forged = await signFor(note, 1n, generatePqcKeypair().secretKey);
  const bad = await pub.readContract({ address: book, abi, functionName: "check", args: [signer, recipient, note, 1n, forged] });
  const altered = await pub.readContract({ address: book, abi, functionName: "check", args: [signer, recipient, "First light on diana!!", 1n, sig] });
  console.log(`check genuine=${ok} forged=${bad} altered=${altered}`);
  const gas = await pub.estimateContractGas({ address: book, abi, functionName: "press", args: [signer, recipient, note, 1n, sig], account: wallet.account });
  console.log("press gas estimate:", gas);
}

if (mode === "all" || mode === "evm") {
  const note = "Pressed through the EVM lane";
  const sig = await signFor(note, 2n);
  const hash = await wallet.writeContract({ address: book, abi, functionName: "press", args: [signer, recipient, note, 2n, sig] });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log("evm press:", hash, r.status, "gas", r.gasUsed);
}

if (mode === "all" || mode === "native") {
  const note = "Pressed by a hybrid-signed native tx";
  const sig = await signFor(note, 3n);
  const payload = encodeFunctionData({ abi, functionName: "press", args: [signer, recipient, note, 3n, sig] });
  const m = msg.crossvm.crossVmCall({
    sender: acc.cosmos,
    sourceVm: process.env.SRC_VM ?? "native",
    targetVm: "evm",
    targetContract: book,
    payload: hexToBytes(payload),
    funds: [],
    async: false,
  });
  const res = await fetch(`${net.endpoints.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`).then((x) => x.json());
  const base = res.account.base_account ?? res.account;
  const s = new EthNativeSigner(acc, { signMode: "hybrid", rest: net.endpoints.rest });
  const client = await StargateClient.connect(net.endpoints.rpc);
  try {
    const out = await s.signAndBroadcast(client, {
      chainId: net.chainId,
      accountNumber: BigInt(base.account_number),
      sequence: BigInt(base.sequence),
      fee: { amount: [{ denom: "uqor", amount: "400000" }], gas: "4000000" },
      messages: [m],
    });
    console.log("native press:", out.transactionHash, "code", (out as any).code, (out as any).rawLog?.slice?.(0, 300) ?? "");
  } finally {
    client.disconnect();
  }
}

console.log("total in book:", await pub.readContract({ address: book, abi, functionName: "total" }));
