/**
 * Deploy Longhand to the QoreChain testnet (qorechain-diana, EVM chain 9800).
 *
 * Needs PRIVATE_KEY in .env, an ML-DSA-87 key registered for that account and
 * an open EVM window (`npm run window register`, then `npm run window open`).
 * Writes the address to deployments/testnet.json.
 */
import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { qorechainTestnet } from "@qorechain/evm";

const artifact = JSON.parse(
  fs.readFileSync(path.join("artifacts", "contracts", "Longhand.sol", "Longhand.json"), "utf8"),
);
const account = privateKeyToAccount(process.env.PRIVATE_KEY as Hex);
const transport = http("https://evm-testnet.qore.host");
const publicClient = createPublicClient({ chain: qorechainTestnet, transport });
const wallet = createWalletClient({ account, chain: qorechainTestnet, transport });

const hash = await wallet.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode as Hex,
  args: ["qorechain-diana"],
});
console.log("deploy tx:", hash);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
console.log("status:", receipt.status, "address:", receipt.contractAddress, "gas:", receipt.gasUsed);

fs.mkdirSync("deployments", { recursive: true });
fs.writeFileSync(
  path.join("deployments", "testnet.json"),
  JSON.stringify(
    {
      network: "qorechain-diana",
      evmChainId: 9800,
      Longhand: receipt.contractAddress,
      deployTx: hash,
      deployer: account.address,
      block: Number(receipt.blockNumber),
      deployedAt: new Date().toISOString(),
    },
    null,
    2,
  ) + "\n",
);
