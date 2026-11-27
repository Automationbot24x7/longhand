/** Make a real, unpressed slip signed by the dev account's registered ML-DSA-87 key (same bytes QoreX signs), for screenshots. */
import fs from "node:fs";
import { createPublicClient, defineChain, http, bytesToHex, hexToBytes, type Hex } from "viem";
import { deriveUnifiedAccount, pqcSign } from "@qorechain/sdk";
const abi = JSON.parse(fs.readFileSync("artifacts/contracts/Longhand.sol/Longhand.json", "utf8")).abi;
const BOOK = "0xd4c62baf1c4873aef8937d5a4a792bb43df04adb" as Hex;
const pub = createPublicClient({ chain: defineChain({ id: 9800, name: "d", nativeCurrency: { name: "Q", symbol: "Q", decimals: 18 }, rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } } }), transport: http() });
const dev = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 0);
const to = "0x444f960ae80518a533e326cf0c6971184c5dd8a5" as Hex; // Rajeev's QoreX
const note = "For Rajeev, written before Q-Day";
const serial = 1795700000000n;
const signed = (await pub.readContract({ address: BOOK, abi, functionName: "signBytes", args: [dev.evm, to, note, serial] })) as Hex;
const pq = bytesToHex(pqcSign(dev.pqc.secretKey, hexToBytes(signed)));
const b64u = (h: Hex) => Buffer.from(hexToBytes(h)).toString("base64url");
const json = JSON.stringify({ s: dev.evm.toLowerCase(), r: to, n: note, k: serial.toString(), p: b64u(pq) });
fs.writeFileSync("C:/Hackathon/qorechain/longhand-film/out/slip.txt", Buffer.from(json).toString("base64url"));
console.log("slip ok", json.length);
