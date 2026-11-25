// The Longhand press office. A signer's QoreX wallet cannot send a cross-VM
// call (it only signs messages it can show in full), so the press works like
// a post office:
//   1. the autograph is already signed in QoreX (ML-DSA-87, checked on chain);
//   2. the person pays postage with an ordinary QoreX send to this office,
//      hybrid-signed, with the autograph's fingerprint in the memo;
//   3. the office checks the autograph, checks the postage on chain, and
//      presses the autograph into the book with its own hybrid-signed native
//      transaction (MsgCrossVMCall into the EVM book contract).
// The office cannot forge anything: the book contract re-checks the ML-DSA-87
// signature against the signer's registered key on every press.
import { createPublicClient, defineChain, encodeFunctionData, hexToBytes, http, keccak256, type Hex } from "viem";
import { EthNativeSigner, deriveUnifiedAccount, evmToQor, getNetwork, msg, type UnifiedAccount } from "@qorechain/sdk";

export const BOOK = "0xd4c62baf1c4873aef8937d5a4a792bb43df04adb" as Hex;
export const POSTAGE_UQOR = 250_000n; // 0.25 test QOR, about what a press costs in fees
const REST = "https://api-testnet.qore.host";
const EVM_RPC = "https://evm-testnet.qore.host";
const net = getNetwork("testnet");

const abi = [
  { type: "function", name: "signBytes", stateMutability: "view", inputs: [{ name: "signer", type: "address" }, { name: "recipient", type: "address" }, { name: "note", type: "string" }, { name: "serial", type: "uint64" }], outputs: [{ type: "bytes" }] },
  { type: "function", name: "check", stateMutability: "view", inputs: [{ name: "signer", type: "address" }, { name: "recipient", type: "address" }, { name: "note", type: "string" }, { name: "serial", type: "uint64" }, { name: "pqSignature", type: "bytes" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "pressed", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "total", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "press", stateMutability: "nonpayable", inputs: [{ name: "signer", type: "address" }, { name: "recipient", type: "address" }, { name: "note", type: "string" }, { name: "serial", type: "uint64" }, { name: "pqSignature", type: "bytes" }], outputs: [{ type: "uint256" }] },
] as const;

const evm = createPublicClient({
  chain: defineChain({ id: 9800, name: "qorechain-diana", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } }),
  transport: http(EVM_RPC),
});

export type PressRequest = { signer: Hex; recipient: Hex; note: string; serial: string; pq: Hex; postageTx: string };
export type PressResult = { status: number; body: Record<string, unknown> };

let cachedAccount: { mnemonic: string; acc: UnifiedAccount } | null = null;
async function office(mnemonic: string): Promise<UnifiedAccount> {
  if (!cachedAccount || cachedAccount.mnemonic !== mnemonic) {
    cachedAccount = { mnemonic, acc: await deriveUnifiedAccount(mnemonic.trim(), 0) };
  }
  return cachedAccount.acc;
}

export async function officeAddress(mnemonic: string): Promise<string> {
  return (await office(mnemonic)).cosmos;
}

const fail = (status: number, error: string): PressResult => ({ status, body: { ok: false, error } });
const isHex = (v: unknown, bytes?: number) => typeof v === "string" && /^0x[0-9a-fA-F]*$/.test(v) && v.length % 2 === 0 && (bytes === undefined || v.length === 2 + bytes * 2);

async function getJson(url: string): Promise<any> {
  const r = await fetch(url);
  if (!r.ok) return { __status: r.status, ...(await r.json().catch(() => ({}))) };
  return r.json();
}

async function waitTx(hash: string, tries = 20): Promise<any | null> {
  for (let i = 0; i < tries; i++) {
    const j = await getJson(`${REST}/cosmos/tx/v1beta1/txs/${hash}`);
    if (j?.tx_response) return j;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

/** Broadcasts signed tx bytes over the public REST API (fetch only, so it runs in a Worker). */
const restBroadcaster = {
  async broadcastTx(tx: Uint8Array) {
    let bin = "";
    for (const b of tx) bin += String.fromCharCode(b);
    const r = await fetch(`${REST}/cosmos/tx/v1beta1/txs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tx_bytes: btoa(bin), mode: "BROADCAST_MODE_SYNC" }),
    });
    const j: any = await r.json();
    const res = j.tx_response ?? {};
    if (res.code) return { code: res.code, transactionHash: res.txhash, rawLog: res.raw_log };
    const done = await waitTx(res.txhash);
    const t = done?.tx_response ?? {};
    return {
      code: Number(t.code ?? (done ? 0 : 1)),
      transactionHash: res.txhash,
      height: Number(t.height ?? 0),
      gasUsed: BigInt(t.gas_used ?? 0),
      gasWanted: BigInt(t.gas_wanted ?? 0),
      rawLog: done ? t.raw_log : "not included in time",
    };
  },
};

export async function handlePress(req: PressRequest, mnemonic: string): Promise<PressResult> {
  // 1. Shape.
  if (!isHex(req.signer, 20) || !isHex(req.recipient, 20) || !isHex(req.pq, 4627)) return fail(400, "Malformed autograph.");
  if (typeof req.note !== "string" || !/^\d{1,19}$/.test(String(req.serial))) return fail(400, "Malformed autograph.");
  if (typeof req.postageTx !== "string" || !/^[0-9A-Fa-f]{64}$/.test(req.postageTx)) return fail(400, "Missing postage transaction.");
  const signer = req.signer.toLowerCase() as Hex;
  const recipient = req.recipient.toLowerCase() as Hex;
  const serial = BigInt(req.serial);

  // 2. The autograph itself, asked of the chain (pqcKeyStatus + pqcVerify inside the book).
  let signed: Hex;
  try {
    signed = (await evm.readContract({ address: BOOK, abi, functionName: "signBytes", args: [signer, recipient, req.note, serial] })) as Hex;
  } catch {
    return fail(400, "The book refused this dedication (one line, 1 to 140 bytes).");
  }
  const key = keccak256(signed);
  if (await evm.readContract({ address: BOOK, abi, functionName: "pressed", args: [key] })) return fail(409, "Already in the book.");
  const genuine = await evm.readContract({ address: BOOK, abi, functionName: "check", args: [signer, recipient, req.note, serial, req.pq] });
  if (!genuine) return fail(422, "Not in their hand: the chain refused this signature.");

  // 3. The postage: a successful, hybrid-signed QoreX send to this office from the signer or the recipient, memo = fingerprint.
  const me = await office(mnemonic);
  const tx = await waitTx(req.postageTx.toUpperCase(), 12);
  if (!tx) return fail(402, "Postage not found on chain yet. Try again in a few seconds.");
  const resp = tx.tx_response;
  if (Number(resp.code) !== 0) return fail(402, "The postage transaction failed on chain.");
  const memo: string = tx.tx?.body?.memo ?? "";
  if (memo.trim().toLowerCase() !== `longhand:${key}`) return fail(402, "The postage memo does not match this autograph.");
  const payers = [evmToQor(signer), evmToQor(recipient)];
  const paid = (tx.tx?.body?.messages ?? []).some(
    (m: any) =>
      m["@type"] === "/cosmos.bank.v1beta1.MsgSend" &&
      m.to_address === me.cosmos &&
      payers.includes(m.from_address) &&
      (m.amount ?? []).some((c: any) => c.denom === "uqor" && BigInt(c.amount) >= POSTAGE_UQOR),
  );
  if (!paid) return fail(402, `Postage must be at least ${Number(POSTAGE_UQOR) / 1e6} QOR to the press office, paid by the signer or the recipient.`);
  const hybrid = (resp.events ?? []).some((e: any) => e.type === "pqc_hybrid_verify");
  if (!hybrid) return fail(402, "The postage was not hybrid-signed.");

  // 4. Press, hybrid-signed (secp256k1 + ML-DSA-87), as a native cross-VM call into the book.
  const payload = encodeFunctionData({ abi, functionName: "press", args: [signer, recipient, req.note, serial, req.pq] });
  const m = msg.crossvm.crossVmCall({
    sender: me.cosmos,
    sourceVm: "cosmwasm", // validated against the target; the chain records the real origin ("native")
    targetVm: "evm",
    targetContract: BOOK,
    payload: hexToBytes(payload),
    funds: [],
    async: false,
  });
  const acct = await getJson(`${REST}/cosmos/auth/v1beta1/accounts/${me.cosmos}`);
  const base = acct.account?.base_account ?? acct.account;
  const signerTx = new EthNativeSigner(me, { signMode: "hybrid", rest: REST });
  const out = await signerTx.signAndBroadcast(restBroadcaster as any, {
    chainId: net.chainId,
    accountNumber: BigInt(base.account_number),
    sequence: BigInt(base.sequence),
    fee: { amount: [{ denom: "uqor", amount: "300000" }], gas: "3000000" },
    messages: [m],
    memo: `longhand press ${key.slice(0, 18)}`,
  } as any);
  if (out.code !== 0) return fail(502, `The press failed on chain (code ${out.code}). ${out.rawLog ?? ""}`);

  // 5. Which number did it get?
  const total = (await evm.readContract({ address: BOOK, abi, functionName: "total" })) as bigint;
  return { status: 200, body: { ok: true, pressTx: out.transactionHash, total: total.toString(), fingerprint: key } };
}
