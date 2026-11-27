/** End-to-end test of the press office in Node: sign, pay postage (hybrid MsgSend with the fingerprint memo), press. */
import fs from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { createPublicClient, defineChain, http, keccak256, bytesToHex, hexToBytes, type Hex } from "viem";
import { EthNativeSigner, deriveUnifiedAccount, getNetwork, msg, pqcSign, generatePqcKeypair } from "@qorechain/sdk";
import { BOOK, POSTAGE_UQOR, handlePress, officeAddress } from "../../relay/src/press.ts";

const net = getNetwork("testnet");
const abi = JSON.parse(fs.readFileSync("artifacts/contracts/Longhand.sol/Longhand.json", "utf8")).abi;
const pub = createPublicClient({ chain: defineChain({ id: 9800, name: "d", nativeCurrency: { name: "Q", symbol: "Q", decimals: 18 }, rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } } }), transport: http() });
const officeM = JSON.parse(fs.readFileSync("C:/Hackathon/qorechain/Credentials/longhand-office.json", "utf8")).mnemonic;
const dev = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 0);
const friend = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 1);
const office = await officeAddress(officeM);
const note = process.argv[2] ?? "Posted through the Longhand press office";
const serial = BigInt(Date.now());
const forge = process.argv.includes("--forge");

const signed = (await pub.readContract({ address: BOOK, abi, functionName: "signBytes", args: [dev.evm, friend.evm, note, serial] })) as Hex;
const key = keccak256(signed);
const pq = bytesToHex(pqcSign(forge ? generatePqcKeypair().secretKey : dev.pqc.secretKey, hexToBytes(signed)));

const res = await fetch(`${net.endpoints.rest}/cosmos/auth/v1beta1/accounts/${dev.cosmos}`).then((x) => x.json());
const base = res.account.base_account ?? res.account;
const c = await StargateClient.connect(net.endpoints.rpc);
const postage = await new EthNativeSigner(dev, { signMode: "hybrid", rest: net.endpoints.rest }).signAndBroadcast(c, {
  chainId: net.chainId, accountNumber: BigInt(base.account_number), sequence: BigInt(base.sequence),
  fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
  messages: [msg.bank.send({ fromAddress: dev.cosmos, toAddress: office, amount: [{ denom: "uqor", amount: POSTAGE_UQOR.toString() }] })],
  memo: `longhand:${key}`,
} as any);
c.disconnect();
console.log("postage", postage.transactionHash);
const req = { signer: dev.evm as Hex, recipient: friend.evm as Hex, note, serial: serial.toString(), pq, postageTx: postage.transactionHash };
const live = process.argv.find((a) => a.startsWith("--live="))?.slice(7);
if (live) {
  const r = await fetch(`${live}/press`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req) });
  console.log("live", r.status, await r.text());
} else {
  const out = await handlePress(req, officeM);
  console.log(out.status, JSON.stringify(out.body));
}
