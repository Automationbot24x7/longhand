// Everything Longhand needs from QoreChain: the book contract, reads over the
// public EVM RPC (it allows browser origins), and the hybrid-signed native
// message QoreX sends to press an autograph.
import { createPublicClient, defineChain, encodeFunctionData, hexToBytes, http, keccak256, type Hex } from "viem";
import { evmToQor, msg, qorToEvm, qorechainRegistry } from "@qorechain/sdk";
import abiJson from "./longhand-abi.json";

export const abi = abiJson as any;
export const CHAIN_ID = "qorechain-diana";
export const BOOK = "0xd4c62baf1c4873aef8937d5a4a792bb43df04adb" as Hex;
export const EXPLORER = "https://explore.qore.network";
export const ML_DSA_87_SIGNATURE_BYTES = 4627;
export const CLASSICAL_SIGNATURE_BYTES = 65;
export const MAX_NOTE_BYTES = 140;

export const qorechainDiana = defineChain({
  id: 9800,
  name: "QoreChain Testnet (diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: "https://explore.qore.network" } },
});

export const client = createPublicClient({
  chain: qorechainDiana,
  transport: http("https://evm-testnet.qore.host"),
});

export type Autograph = {
  id: bigint;
  signer: Hex;
  recipient: Hex;
  serial: bigint;
  note: string;
  pqSignature: Hex;
  blockNumber: bigint;
};

/** Accept a qor1… or 0x… address and return the 0x form (same 20 bytes). */
export function toEvm(input: string): Hex {
  const v = input.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(v)) return v.toLowerCase() as Hex;
  if (/^qor1[0-9a-z]{38}$/.test(v)) return (qorToEvm(v) as string).toLowerCase() as Hex;
  throw new Error("Enter a qor1… or 0x… address.");
}

export function toQor(evm: string): string {
  return evmToQor(evm) as string;
}

export function short(a: string): string {
  return a.length > 14 ? `${a.slice(0, 8)}…${a.slice(-5)}` : a;
}

export function noteBytes(note: string): number {
  return new TextEncoder().encode(note).length;
}

/** The exact text QoreX shows the signer (built by the contract itself). */
export async function autographText(signer: Hex, recipient: Hex, note: string, serial: bigint): Promise<string> {
  return (await client.readContract({
    address: BOOK,
    abi,
    functionName: "autographText",
    args: [signer, recipient, note, serial],
  })) as string;
}

/** Free on-chain check (eth_call): pqcKeyStatus + pqcVerify inside the contract. */
export async function checkOnChain(signer: Hex, recipient: Hex, note: string, serial: bigint, pq: Hex): Promise<boolean> {
  return (await client.readContract({
    address: BOOK,
    abi,
    functionName: "check",
    args: [signer, recipient, note, serial, pq],
  })) as boolean;
}

/** keccak256 of the signed bytes: the autograph's fingerprint, written in the postage memo. */
export async function fingerprint(signer: Hex, recipient: Hex, note: string, serial: bigint): Promise<Hex> {
  const bytes = (await client.readContract({
    address: BOOK,
    abi,
    functionName: "signBytes",
    args: [signer, recipient, note, serial],
  })) as Hex;
  return keccak256(bytes);
}

export const RELAY_URL: string = (import.meta.env.VITE_RELAY_URL as string | undefined) ?? "http://localhost:8799";

export async function office(): Promise<{ office: string; postageUqor: string }> {
  const r = await fetch(`${RELAY_URL}/office`);
  if (!r.ok) throw new Error("The press office is not answering.");
  return r.json();
}

/** The postage: an ordinary bank send QoreX can show in full, hybrid-signed, with the fingerprint as memo. */
export function postageMessage(fromQor: string, officeQor: string, uqor: string) {
  const m = msg.bank.send({ fromAddress: fromQor, toAddress: officeQor, amount: [{ denom: "uqor", amount: uqor }] });
  return { typeUrl: m.typeUrl, value: qorechainRegistry().encode(m) };
}

export async function askPress(body: { signer: Hex; recipient: Hex; note: string; serial: string; pq: Hex; postageTx: string }) {
  const r = await fetch(`${RELAY_URL}/press`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: `Press office error ${r.status}` }));
  return j as { ok: boolean; error?: string; pressTx?: string; total?: string };
}

export async function alreadyPressed(signer: Hex, recipient: Hex, note: string, serial: bigint): Promise<boolean> {
  const bytes = (await client.readContract({
    address: BOOK,
    abi,
    functionName: "signBytes",
    args: [signer, recipient, note, serial],
  })) as Hex;
  return (await client.readContract({ address: BOOK, abi, functionName: "pressed", args: [keccak256(bytes)] })) as boolean;
}

/** Signer's registered post-quantum key, read through the contract's precompile. */
export async function keyStatus(account: Hex): Promise<{ registered: boolean; algorithmId: number }> {
  const res = (await client.readContract({
    address: "0x0000000000000000000000000000000000000a02",
    abi: [
      {
        type: "function",
        name: "pqcKeyStatus",
        stateMutability: "view",
        inputs: [{ name: "account", type: "address" }],
        outputs: [
          { name: "registered", type: "bool" },
          { name: "algorithmId", type: "uint8" },
          { name: "pubkey", type: "bytes" },
        ],
      },
    ],
    functionName: "pqcKeyStatus",
    args: [account],
  })) as [boolean, number, Hex];
  return { registered: res[0], algorithmId: Number(res[1]) };
}

/**
 * The native message QoreX signs (secp256k1 + ML-DSA-87) to press an autograph:
 * a cross-VM call from the native lane into the EVM book. It needs no EVM window
 * and no EVM wallet. Note: the chain derives the real origin lane itself and
 * records "native", but it still validates the source_vm field against the
 * target, so a non-EVM value ("cosmwasm") has to be sent.
 */
export function pressMessage(senderQor: string, a: { signer: Hex; recipient: Hex; note: string; serial: bigint; pq: Hex }) {
  const payload = encodeFunctionData({
    abi,
    functionName: "press",
    args: [a.signer, a.recipient, a.note, a.serial, a.pq],
  });
  const m = msg.crossvm.crossVmCall({
    sender: senderQor,
    sourceVm: "cosmwasm",
    targetVm: "evm",
    targetContract: BOOK,
    payload: hexToBytes(payload),
    funds: [],
    async: false,
  });
  return { typeUrl: m.typeUrl, value: qorechainRegistry().encode(m) };
}

type Stored = { signer: Hex; recipient: Hex; serial: bigint; blockNumber: bigint; signatureHash: Hex; signatureData: Hex; note: string };

/**
 * One autograph: its record and its full signature, both from contract
 * storage. (Logs are not used: a press that arrives from the native lane
 * emits no log the EVM JSON-RPC can serve.)
 */
export async function readAutograph(id: bigint): Promise<Autograph> {
  const [st, sig] = await Promise.all([
    client.readContract({ address: BOOK, abi, functionName: "autograph", args: [id] }) as Promise<Stored>,
    client.readContract({ address: BOOK, abi, functionName: "signatureOf", args: [id] }) as Promise<Hex>,
  ]);
  return {
    id,
    signer: st.signer.toLowerCase() as Hex,
    recipient: st.recipient.toLowerCase() as Hex,
    serial: st.serial,
    note: st.note,
    pqSignature: sig,
    blockNumber: st.blockNumber,
  };
}

async function readIds(ids: bigint[]): Promise<Autograph[]> {
  const out: Autograph[] = [];
  for (let i = 0; i < ids.length; i += 6) {
    out.push(...(await Promise.all(ids.slice(i, i + 6).map(readAutograph))));
  }
  return out;
}

/** Autographs in the book, newest first. Filter by signer or recipient, or ask for one id. */
export async function readBook(filter?: { signer?: Hex; recipient?: Hex; id?: bigint; limit?: number }): Promise<Autograph[]> {
  let ids: bigint[];
  if (filter?.id !== undefined) ids = [filter.id];
  else if (filter?.recipient) ids = [...((await client.readContract({ address: BOOK, abi, functionName: "receivedBy", args: [filter.recipient] })) as bigint[])];
  else if (filter?.signer) ids = [...((await client.readContract({ address: BOOK, abi, functionName: "givenBy", args: [filter.signer] })) as bigint[])];
  else {
    const total = (await client.readContract({ address: BOOK, abi, functionName: "total" })) as bigint;
    ids = [];
    for (let i = total - 1n; i >= 0n; i--) ids.push(i);
  }
  ids.sort((a, b) => Number(b - a));
  return readIds(ids.slice(0, filter?.limit ?? 48));
}

export function explorerTx(hash: string): string {
  return `${EXPLORER}/tx/${hash.replace(/^0x/, "")}`;
}

export function explorerBlock(n: bigint): string {
  return `${EXPLORER}/block/${n}`;
}

export function b64ToHex(b64: string): Hex {
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  let out = "0x";
  for (let i = 0; i < bin.length; i++) out += bin.charCodeAt(i).toString(16).padStart(2, "0");
  return out as Hex;
}

export function hexToB64url(hex: Hex): string {
  const bytes = hexToBytes(hex);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
