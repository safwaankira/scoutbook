// Finds the Hedera account created for the agent's EVM address and saves it to .env.
import "dotenv/config";
import { PrivateKey } from "@hashgraph/sdk";
import { accountForEvm, agentClient, balances } from "../src/hedera.js";
import { loadConfig } from "../src/config.js";
import { setEnv } from "./env.js";

const net = (process.env.HEDERA_NETWORK ?? "testnet") as "testnet" | "mainnet";
const k = PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY!.replace(/^0x/, ""));
const evm = `0x${k.publicKey.toEvmAddress()}`;
const id = await accountForEvm(net, evm);
if (!id) { console.log(`no ${net} account for ${evm} yet. Send it some HBAR first (testnet: https://portal.hedera.com/faucet).`); process.exit(1); }
setEnv("HEDERA_ACCOUNT_ID", id);
const c = loadConfig({ ...process.env, HEDERA_ACCOUNT_ID: id } as Record<string, string>);
const b = await balances(agentClient(c), id, net);
console.log(`${net} account ${id} (${evm})\nbalance: ${b.hbar} HBAR, ${b.usdc} USDC\nhttps://hashscan.io/${net}/account/${id}`);
process.exit(0);
