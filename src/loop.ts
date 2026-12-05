// The agent's jobs, shared by the server (src/index.ts) and one-off scripts.
import type { Client } from "@hashgraph/sdk";
import { hashscan, type Config } from "./config.js";
import { agentKey } from "./hedera.js";
import { kvGet, kvSet, record, type DB, type TopicWriter } from "./ledger/index.js";
import { liveBooks } from "./state.js";
import { devpost, githubBounties, isCrypto } from "./scanner/sources.js";
import { rank, type Ranked } from "./scanner/rank.js";
import { probes, runChecks, type Checks } from "./health/index.js";
import { extractPrice, factLine, modelProposal, quote, swapHbarToUsdc } from "./treasury/index.js";
import { approveSwap, pricesAgree } from "./policy/books.js";
import { buyInput, parseSellers } from "./buyer/index.js";

export type Feed = { items: Ranked[]; at: string | null; errors: string[] };

export function agentJobs(c: Config, client: Client, db: DB, topic?: TopicWriter) {
  const deps = { db, topic };
  const books = () => liveBooks(c, client, db);
  let feed: Feed = JSON.parse(kvGet(db, "feed") ?? '{"items":[],"at":null,"errors":[]}');
  // remembered across restarts, so a redeploy does not re-announce every check on the public ledger
  let health: Checks = JSON.parse(kvGet(db, "health") ?? "{}");
  let lastTreasury: unknown = JSON.parse(kvGet(db, "treasury") ?? "null");

  async function scan() {
    const [a, b] = await Promise.all([devpost(), githubBounties(c.GITHUB_TOKEN)]);
    const errors = [a.error, b.error].filter(Boolean) as string[];
    // crypto only, and worth a paid call: GitHub bounties need a stated prize of at least $50
    const items = rank([...a.items, ...b.items].filter((i) => isCrypto(i) && (i.source !== "github" || ((i.prizeUsd ?? 0) >= 50 && !/test bounty/i.test(i.title)))));
    feed = items.length ? { items, at: new Date().toISOString(), errors } : { ...feed, items: feed.items.filter(isCrypto), errors };
    kvSet(db, "feed", JSON.stringify(feed));
    console.log(`scan: ${items.length} ranked, errors=${errors.join(",") || "none"}`);
  }

  async function treasuryTick() {
    if (c.HEDERA_NETWORK !== "mainnet") {
      lastTreasury = { at: new Date().toISOString(), note: "treasury runs on mainnet only (SaucerSwap)" };
      return lastTreasury;
    }
    let s = await books();
    const q = await quote(1).catch(() => 0n);
    const usdcPerHbar = Number(q) / 1e6;
    // Input the agent pays for: a verified HBAR/USD price from another agent, cross-checked against SaucerSwap.
    let oracle: number | null = null;
    const bought = await buyInput(c, parseSellers(c.PRICE_ORACLE), { db, topic, books });
    if (bought.ok) oracle = extractPrice(bought.data);
    if (oracle && !pricesAgree(oracle, usdcPerHbar)) {
      const memo = `treasury HOLD: paid oracle $${oracle.toFixed(5)} vs SaucerSwap $${usdcPerHbar.toFixed(5)} disagree by more than 3%`;
      await record({ kind: "decision", memo }, deps);
      lastTreasury = { at: new Date().toISOString(), result: "hold", reason: memo, oracleUsdPerHbar: oracle, quoteUsdcPerHbar: usdcPerHbar };
      kvSet(db, "treasury", JSON.stringify(lastTreasury));
      return lastTreasury;
    }
    if (oracle) s = { ...s, hbarUsd: oracle };
    const p = await modelProposal(s, usdcPerHbar, { apiKey: c.DEEPSEEK_API_KEY, model: c.DEEPSEEK_MODEL });
    let outcome: Record<string, unknown> = { at: new Date().toISOString(), proposal: p, quoteUsdcPerHbar: usdcPerHbar, oracleUsdPerHbar: oracle, oracleSource: bought.ok ? bought.seller : "none (mirror rate)" };
    if (p.direction === "HOLD") {
      await record({ kind: "decision", memo: `treasury HOLD [${factLine(s)}]: ${p.reason}` }, deps);
      outcome = { ...outcome, result: "hold" };
    } else {
      const d = approveSwap(s, p);
      if (!d.ok) {
        await record({ kind: "decision", memo: `treasury proposal REJECTED (${d.reason}) [${factLine(s)}]: ${p.amountHbar} HBAR to USDC; ${p.reason}` }, deps);
        outcome = { ...outcome, result: "rejected", reason: d.reason };
      } else {
        const { txId } = await swapHbarToUsdc(client, s, p, `0x${agentKey(c).publicKey.toEvmAddress()}`);
        await record({ kind: "swap", memo: `swapped ${p.amountHbar} HBAR to USDC on SaucerSwap [${factLine(s)}]: ${p.reason}`, amountTinybar: String(Math.round(p.amountHbar * 1e8)), token: "HBAR", counterparty: "SaucerSwap V1", txId }, deps);
        outcome = { ...outcome, result: "swapped", txUrl: hashscan("mainnet", "transaction", txId) };
      }
    }
    lastTreasury = outcome;
    kvSet(db, "treasury", JSON.stringify(outcome));
    return outcome;
  }

  async function healthTick() {
    health = await runChecks(health, probes(c, { feedAt: () => feed.at }), deps);
    kvSet(db, "health", JSON.stringify(health));
    return health;
  }

  return { books, scan, treasuryTick, healthTick, feed: () => feed, health: () => health, lastTreasury: () => lastTreasury };
}
