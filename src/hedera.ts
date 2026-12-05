// Thin wrapper over the Hedera SDK: one client for the agent's own account.
import {
  AccountId, Client, PrivateKey, TopicId, TopicMessageSubmitTransaction, TopicCreateTransaction,
  TransferTransaction, Hbar, HbarUnit, TokenAssociateTransaction, TokenId,
} from "@hashgraph/sdk";
import { USDC, mirrorBase, type Config } from "./config.js";
import type { TopicWriter } from "./ledger/index.js";

export function agentKey(c: Config): PrivateKey {
  const k = c.HEDERA_PRIVATE_KEY.replace(/^0x/, "");
  return PrivateKey.fromStringECDSA(k);
}

export function agentClient(c: Config): Client {
  if (!c.HEDERA_ACCOUNT_ID) throw new Error("HEDERA_ACCOUNT_ID is not set (fund the agent's EVM address first, then run npm run account:check)");
  const client = c.HEDERA_NETWORK === "mainnet" ? Client.forMainnet() : Client.forTestnet();
  client.setOperator(AccountId.fromString(c.HEDERA_ACCOUNT_ID), agentKey(c));
  client.setDefaultMaxTransactionFee(new Hbar(2));
  return client;
}

export class HederaTopicWriter implements TopicWriter {
  constructor(private client: Client, private topicId: string) {}
  async submit(json: string): Promise<{ sequence: number }> {
    const tx = await new TopicMessageSubmitTransaction({ topicId: TopicId.fromString(this.topicId), message: json }).execute(this.client);
    const receipt = await tx.getReceipt(this.client);
    return { sequence: Number(receipt.topicSequenceNumber ?? 0) };
  }
}

export async function createTopic(client: Client, memo: string, key: PrivateKey): Promise<string> {
  const tx = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey).setAdminKey(key.publicKey).execute(client);
  const r = await tx.getReceipt(client);
  return r.topicId!.toString();
}

export async function transferHbar(client: Client, from: string, to: string, hbar: number, memo: string): Promise<string> {
  const amount = Hbar.from(hbar, HbarUnit.Hbar);
  const tx = await new TransferTransaction()
    .addHbarTransfer(AccountId.fromString(from), amount.negated())
    .addHbarTransfer(AccountId.fromString(to), amount)
    .setTransactionMemo(memo.slice(0, 100))
    .execute(client);
  await tx.getReceipt(client);
  return tx.transactionId.toString();
}

export async function associateUsdc(client: Client, account: string, net: "testnet" | "mainnet", key: PrivateKey): Promise<string> {
  const tx = await new TokenAssociateTransaction()
    .setAccountId(AccountId.fromString(account))
    .setTokenIds([TokenId.fromString(USDC[net])])
    .freezeWith(client)
    .sign(key);
  const res = await tx.execute(client);
  await res.getReceipt(client);
  return res.transactionId.toString();
}

/** Balances from the Mirror Node (free, no gRPC). */
export async function balances(_client: Client | null, account: string, net: "testnet" | "mainnet", f: typeof fetch = fetch): Promise<{ hbar: number; usdc: number }> {
  const r = await f(`${mirrorBase(net)}/api/v1/accounts/${account}?limit=1&transactions=false`);
  if (!r.ok) throw new Error(`mirror balance ${r.status}`);
  const j = (await r.json()) as { balance: { balance: number; tokens: { token_id: string; balance: number }[] } };
  const usdc = j.balance.tokens.find((t) => t.token_id === USDC[net]);
  return { hbar: j.balance.balance / 1e8, usdc: usdc ? usdc.balance / 10 ** USDC.decimals : 0 };
}

/** Mirror Node: account id that owns an EVM alias (after the first HBAR transfer auto-creates it). */
export async function accountForEvm(net: "testnet" | "mainnet", evm: string, f: typeof fetch = fetch): Promise<string | null> {
  const r = await f(`${mirrorBase(net)}/api/v1/accounts/${evm}`);
  if (!r.ok) return null;
  const j = (await r.json()) as { account?: string };
  return j.account ?? null;
}

/** HBAR price in USD from the Mirror Node exchange rate (cents per HBAR). */
export async function hbarUsd(net: "testnet" | "mainnet", f: typeof fetch = fetch): Promise<number> {
  const r = await f(`${mirrorBase(net)}/api/v1/network/exchangerate`);
  if (!r.ok) throw new Error(`exchange rate ${r.status}`);
  const j = (await r.json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } };
  return j.current_rate.cent_equivalent / j.current_rate.hbar_equivalent / 100;
}

/** Decoded JSON messages from a topic, oldest first. */
export async function topicMessages(net: "testnet" | "mainnet", topicId: string, limit = 50, f: typeof fetch = fetch): Promise<unknown[]> {
  const r = await f(`${mirrorBase(net)}/api/v1/topics/${topicId}/messages?limit=${limit}&order=desc`);
  if (!r.ok) return [];
  const j = (await r.json()) as { messages: { message: string; sequence_number: number; consensus_timestamp: string }[] };
  const out: unknown[] = [];
  for (const m of j.messages.reverse()) {
    try { out.push({ seq: m.sequence_number, at: m.consensus_timestamp, ...JSON.parse(Buffer.from(m.message, "base64").toString("utf8")) }); } catch { /* skip */ }
  }
  return out;
}

/** One-time setup transactions: real costs, but not running costs, so they don't set prices or runway. */
export const SETUP_TX_TYPES = new Set(["TOKENASSOCIATE", "CONSENSUSCREATETOPIC", "CRYPTOCREATEACCOUNT", "CRYPTOUPDATEACCOUNT"]);
/** Hedera consensus nodes are accounts 0.0.3–0.0.99; transfers to them are query payments. */
const isNode = (id: string) => { const n = Number(id.split(".")[2]); return n >= 3 && n < 100; };

/** Running network costs in the last `hours` (HBAR), from the Mirror Node: fees on the agent's own
 *  transactions (setup excluded) plus payments to nodes for paid queries. */
export async function feesPaid(net: "testnet" | "mainnet", account: string, hours = 24, f: typeof fetch = fetch): Promise<number> {
  const since = (Date.now() / 1000 - hours * 3600).toFixed(0);
  let url: string | null = `${mirrorBase(net)}/api/v1/transactions?account.id=${account}&timestamp=gt:${since}&limit=100&order=desc`;
  let tinybar = 0;
  for (let page = 0; url && page < 5; page++) {
    const r = await f(url);
    if (!r.ok) break;
    const j = (await r.json()) as { transactions: { transaction_id: string; charged_tx_fee: number; name: string; transfers: { account: string; amount: number }[] }[]; links: { next: string | null } };
    for (const t of j.transactions) {
      if (!t.transaction_id.startsWith(`${account}-`)) continue;
      if (SETUP_TX_TYPES.has(t.name)) continue;
      tinybar += t.charged_tx_fee;
      if (t.name === "CRYPTOTRANSFER") for (const x of t.transfers) if (isNode(x.account) && x.amount > 0) tinybar += x.amount;
    }
    url = j.links.next ? `${mirrorBase(net)}${j.links.next}` : null;
  }
  return tinybar / 1e8;
}
