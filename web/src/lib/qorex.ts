// Thin wrapper over the QoreX wallet's native provider (window.qorex.native).
import { CHAIN_ID, b64ToHex, toEvm } from "./chain";
import type { Hex } from "viem";

type QorexNative = {
  capabilities?: string[];
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<{ bech32Address: string; name?: string; algo?: string }>;
  signArbitrary(chainId: string, signer: string, data: string | Uint8Array): Promise<any>;
  signAndBroadcast(req: {
    chainId: string;
    messages: { typeUrl: string; value: Uint8Array }[];
    memo?: string;
    gasLimit?: number;
  }): Promise<{ txHash: string; code?: number; height?: number; rawLog?: string; log?: string }>;
};

export type Account = { qor: string; evm: Hex };

export function provider(): QorexNative | null {
  return ((window as any).qorex?.native as QorexNative) ?? null;
}

export function hasQorex(): boolean {
  return provider() !== null;
}

export async function connect(): Promise<Account> {
  const q = provider();
  if (!q) throw new Error("QoreX is not installed in this browser.");
  try {
    await q.enable(CHAIN_ID);
  } catch (e) {
    throw new Error(
      `QoreX did not connect: ${(e as Error).message}. Make sure the wallet is switched to Testnet (qorechain-diana).`,
    );
  }
  const key = await q.getKey(CHAIN_ID);
  return { qor: key.bech32Address, evm: toEvm(key.bech32Address) };
}

export type WrittenSignature = { pq: Hex; classical: Hex | null; raw: unknown };

/** Ask QoreX to sign the autograph text. Its ML-DSA-87 part covers "qorechain-msg-v1|" + chainId + "|" + text. */
export async function signText(account: Account, text: string): Promise<WrittenSignature> {
  const q = provider();
  if (!q) throw new Error("QoreX is not installed in this browser.");
  if (q.capabilities && !q.capabilities.includes("signArbitrary")) {
    throw new Error("This QoreX version cannot sign messages yet. Update the extension.");
  }
  const res = await q.signArbitrary(CHAIN_ID, account.qor, text);
  const pqB64: string | undefined = res?.pq?.signature ?? res?.pqSignature ?? res?.signature?.pq?.signature;
  const clB64: string | undefined = res?.classical?.signature ?? res?.signature?.classical?.signature ?? res?.signature;
  if (!pqB64) {
    console.warn("Unexpected signArbitrary result", res);
    throw new Error("QoreX returned no post-quantum signature. Is an ML-DSA-87 key registered for this account?");
  }
  return { pq: b64ToHex(pqB64), classical: typeof clB64 === "string" ? b64ToHex(clB64) : null, raw: res };
}

export async function broadcast(messages: { typeUrl: string; value: Uint8Array }[], memo = "Longhand", gasLimit = 400_000) {
  const q = provider();
  if (!q) throw new Error("QoreX is not installed in this browser.");
  const res = await q.signAndBroadcast({ chainId: CHAIN_ID, messages, memo, gasLimit });
  if (res.code && res.code !== 0) {
    throw new Error(`The chain refused the transaction (code ${res.code}). ${res.rawLog ?? res.log ?? ""}`.trim());
  }
  return res;
}
