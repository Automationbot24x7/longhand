// Small, dependency-light replacements for the two things the page needs from
// the QoreChain SDK: qor1 <-> 0x address conversion (bech32 with prefix "qor",
// same 20 bytes) and the protobuf bytes of a bank MsgSend for QoreX.
import { bech32 } from "@scure/base";

export function qorToEvm(qor: string): string {
  const { prefix, words } = bech32.decode(qor as `${string}1${string}`);
  if (prefix !== "qor") throw new Error("Not a qor1 address.");
  const bytes = bech32.fromWords(words);
  return "0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function evmToQor(evm: string): string {
  const hex = evm.replace(/^0x/, "");
  const bytes = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  return bech32.encode("qor", bech32.toWords(bytes));
}

const te = new TextEncoder();

function varint(n: number): number[] {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
  return out;
}

function field(no: number, bytes: Uint8Array | number[]): number[] {
  return [(no << 3) | 2, ...varint(bytes.length), ...bytes];
}

export const MSG_SEND_TYPE_URL = "/cosmos.bank.v1beta1.MsgSend";

/** cosmos.bank.v1beta1.MsgSend { from_address = 1; to_address = 2; repeated Coin amount = 3 { denom = 1; amount = 2 } } */
export function encodeMsgSend(from: string, to: string, denom: string, amount: string): Uint8Array {
  const coin = [...field(1, te.encode(denom)), ...field(2, te.encode(amount))];
  return new Uint8Array([...field(1, te.encode(from)), ...field(2, te.encode(to)), ...field(3, coin)]);
}
