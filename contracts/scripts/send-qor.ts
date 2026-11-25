/** Send test QOR from the dev account (hybrid-signed bank send). Usage: tsx send-qor.ts <qor1...> <QOR> */
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, deriveUnifiedAccount, getNetwork, isValidBech32, msg, toBase } from "@qorechain/sdk";

const [to, amountQor] = process.argv.slice(2);
if (!isValidBech32(to, "qor")) throw new Error(`not a qor1 address: ${to}`);
const net = getNetwork("testnet");
const acc = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 0);
const res = await fetch(`${net.endpoints.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`).then((x) => x.json());
const base = res.account.base_account ?? res.account;
const signer = new EthNativeSigner(acc, { signMode: "hybrid", rest: net.endpoints.rest });
const client = await StargateClient.connect(net.endpoints.rpc);
const out = await signer.signAndBroadcast(client, {
  chainId: net.chainId,
  accountNumber: BigInt(base.account_number),
  sequence: BigInt(base.sequence),
  fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
  messages: [msg.bank.send({ fromAddress: acc.cosmos, toAddress: to, amount: [{ denom: "uqor", amount: toBase(amountQor) }] })],
});
console.log("sent:", out.transactionHash, "code", (out as any).code ?? 0);
client.disconnect();
