import type { Client } from "@hashgraph/sdk";
import type { Config } from "./config.js";
import { balances, feesPaid, hbarUsd } from "./hedera.js";
import { countKind, syncFromTopic, totals, usdcEarned, usdcSpent, type DB } from "./ledger/index.js";
import type { BooksState } from "./policy/books.js";

const TINY = 1e8;
const iso = (msAgo: number, now: Date) => new Date(now.getTime() - msAgo).toISOString();
const startOfUtcDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();

export function booksFromLedger(
  db: DB,
  live: { hbar: number; usdc: number; hbarUsd: number },
  spendCapTotalHbar: number,
  now = new Date(),
): BooksState {
  const d24 = totals(db, iso(86_400_000, now));
  const u24 = usdcEarned(db, iso(86_400_000, now));
  const today = totals(db, startOfUtcDay(now));
  const all = totals(db, "1970-01-01");
  return {
    hbarBalance: live.hbar,
    usdcBalance: live.usdc,
    hbarUsd: live.hbarUsd,
    // USDC sales count as revenue too, converted at the current price
    revenue24hHbar: Number(d24.earnedTinybar) / TINY + (live.hbarUsd > 0 ? Number(u24.micro) / 1e6 / live.hbarUsd : 0),
    // USDC inputs (micro-USDC) count as costs too, converted at the current price
    cost24hHbar: Number(d24.spentTinybar) / TINY + (live.hbarUsd > 0 ? Number(usdcSpent(db, iso(86_400_000, now))) / 1e6 / live.hbarUsd : 0),
    requests24h: d24.earnCount + u24.count + countKind(db, "decision", iso(86_400_000, now), "free %"),
    spentTodayHbar: Number(today.spentTinybar) / TINY,
    totalSpentHbar: Number(all.spentTinybar) / TINY,
    spendCapTotalHbar,
    swapsToday: countKind(db, "swap", startOfUtcDay(now)),
  };
}

let lastSync = 0;

/** Live books: balances from the network, everything else from the ledger (synced from the HCS topic first). */
export async function liveBooks(c: Config, client: Client, db: DB): Promise<BooksState> {
  if (c.HCS_LEDGER_TOPIC_ID && Date.now() - lastSync > 60_000) {
    await syncFromTopic(db, c.HEDERA_NETWORK, c.HCS_LEDGER_TOPIC_ID).then(() => { lastSync = Date.now(); }).catch((e) => console.error(`ledger sync failed: ${(e as Error).message}`));
  }
  const [b, px, fees] = await Promise.all([
    balances(client, c.HEDERA_ACCOUNT_ID!, c.HEDERA_NETWORK),
    hbarUsd(c.HEDERA_NETWORK),
    feesPaid(c.HEDERA_NETWORK, c.HEDERA_ACCOUNT_ID!).catch(() => 0),
  ]);
  const books = booksFromLedger(db, { hbar: b.hbar, usdc: b.usdc, hbarUsd: px }, c.SPEND_CAP_HBAR_TOTAL);
  // network fees are real costs too: they count toward runway and the price floor, not the spend caps
  return { ...books, cost24hHbar: books.cost24hHbar + fees };
}
