// The agent's jobs, shared by the server (src/index.ts) and one-off scripts.
import type { Client } from "@hashgraph/sdk";
import { hashscan, type Config } from "./config.js";
import { agentKey } from "./hedera.js";
import { kvGet, kvSet, record, type DB, type TopicWriter } from "./ledger/index.js";
import { liveBooks } from "./state.js";
import { devpost, githubBounties } from "./scanner/sources.js";
import { rank, type Ranked } from "./scanner/rank.js";
import { probes, runChecks, type Checks } from "./health/index.js";
import { modelProposal, quote, swapHbarToUsdc } from "./treasury/index.js";
import { approveSwap } from "./policy/books.js";

export type Feed = { items: Ranked[]; at: string | null; errors: string[] };

export function agentJobs(c: Config, client: Client, db: DB, topic?: TopicWriter) {
  const deps = { db, topic };
  const books = () => liveBooks(c, client, db);
  let feed: Feed = JSON.parse(kvGet(db, "feed") ?? '{"items":[],"at":null,"errors":[]}');
  let health: Checks = {};
  let lastTreasury: unknown = JSON.parse(kvGet(db, "treasury") ?? "null");

  async function scan() {
    const [a, b] = await Promise.all([devpost(), githubBounties(c.GITHUB_TOKEN)]);
    const errors = [a.error, b.error].filter(Boolean) as string[];
    const items = rank([...a.items, ...b.items]);
    feed = items.length ? { items, at: new Date().toISOString(), errors } : { ...feed, errors };
    kvSet(db, "feed", JSON.stringify(feed));
    console.log(`scan: ${items.length} ranked, errors=${errors.join(",") || "none"}`);
  }

  async function treasuryTick() {
    if (c.HEDERA_NETWORK !== "mainnet") {
      lastTreasury = { at: new Date().toISOString(), note: "treasury runs on mainnet only (SaucerSwap)" };
      return lastTreasury;
    }
    const s = await books();
    const q = await quote(client, 1).catch(() => 0n);
    const usdcPerHbar = Number(q) / 1e6;
    const p = await modelProposal(s, usdcPerHbar, { apiKey: c.DEEPSEEK_API_KEY, model: c.DEEPSEEK_MODEL });
    let outcome: Record<string, unknown> = { at: new Date().toISOString(), proposal: p, quoteUsdcPerHbar: usdcPerHbar };
    if (p.direction === "HOLD") {
      await record({ kind: "decision", memo: `treasury HOLD: ${p.reason}` }, deps);
      outcome = { ...outcome, result: "hold" };
    } else {
      const d = approveSwap(s, p);
      if (!d.ok) {
        await record({ kind: "decision", memo: `treasury proposal REJECTED (${d.reason}): ${p.amountHbar} HBAR to USDC; ${p.reason}` }, deps);
        outcome = { ...outcome, result: "rejected", reason: d.reason };
      } else {
        const { txId } = await swapHbarToUsdc(client, s, p, `0x${agentKey(c).publicKey.toEvmAddress()}`);
        await record({ kind: "swap", memo: `swapped ${p.amountHbar} HBAR to USDC on SaucerSwap: ${p.reason}`, amountTinybar: String(Math.round(p.amountHbar * 1e8)), token: "HBAR", counterparty: "SaucerSwap V1", txId }, deps);
        outcome = { ...outcome, result: "swapped", txUrl: hashscan("mainnet", "transaction", txId) };
      }
    }
    lastTreasury = outcome;
    kvSet(db, "treasury", JSON.stringify(outcome));
    return outcome;
  }

  async function healthTick() {
    health = await runChecks(health, probes(c, { feedAt: () => feed.at }), deps);
    return health;
  }

  return { books, scan, treasuryTick, healthTick, feed: () => feed, health: () => health, lastTreasury: () => lastTreasury };
}
