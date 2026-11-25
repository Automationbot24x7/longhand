/** Create (once) the testnet-only press-office account, fund it from the dev account, register its ML-DSA-87 key. */
import fs from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, buildRegisterPqcKeyMsg, deriveUnifiedAccount, fetchPqcStatus, generateMnemonic, getNetwork, msg, signProofOfPossession } from "@qorechain/sdk";

const f = "C:/Hackathon/qorechain/Credentials/longhand-office.json";
const net = getNetwork("testnet");
const m = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).mnemonic : generateMnemonic();
const office = await deriveUnifiedAccount(m, 0);
if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify({ note: "TESTNET ONLY: Longhand press office (relay). Never fund on mainnet.", mnemonic: m, cosmos: office.cosmos, evm: office.evm }, null, 2));
fs.writeFileSync("C:/Hackathon/qorechain/longhand/relay/.dev.vars", `OFFICE_MNEMONIC="${m}"\n`);
console.log("office", office.cosmos);

async function send(acc: any, mode: "hybrid" | "classical", messages: any[]) {
  const res = await fetch(`${net.endpoints.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`).then((x) => x.json());
  const base = res.account.base_account ?? res.account;
  const s = new EthNativeSigner(acc, { signMode: mode, rest: net.endpoints.rest });
  const c = await StargateClient.connect(net.endpoints.rpc);
  try {
    const out = await s.signAndBroadcast(c, { chainId: net.chainId, accountNumber: BigInt(base.account_number), sequence: BigInt(base.sequence), fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" }, messages });
    return out.transactionHash;
  } finally {
    c.disconnect();
  }
}

const bal = await fetch(`${net.endpoints.rest}/cosmos/bank/v1beta1/balances/${office.cosmos}/by_denom?denom=uqor`).then((x) => x.json());
if (BigInt(bal.balance?.amount ?? "0") < 5_000_000n) {
  const dev = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 0);
  console.log("fund", await send(dev, "hybrid", [msg.bank.send({ fromAddress: dev.cosmos, toAddress: office.cosmos, amount: [{ denom: "uqor", amount: "30000000" }] })]));
  await new Promise((r) => setTimeout(r, 7000));
}
const st = await fetchPqcStatus({ rest: net.endpoints.rest, address: office.cosmos });
if (!st.registered) {
  const pop = signProofOfPossession({ chainId: net.chainId, account: office.cosmos, keypair: office.pqc });
  console.log("register", await send(office, "classical", [buildRegisterPqcKeyMsg(office.cosmos, { pqcKeypair: office.pqc, proofOfPossession: pop })]));
} else console.log("pq key already registered");
