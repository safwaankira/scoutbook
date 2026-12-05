import type { Client } from "@hashgraph/sdk";
import type { Config } from "./config.js";
import { balances, feesPaid, hbarUsd } from "./hedera.js";
import { countKind, totals, type DB } from "./ledger/index.js";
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
  const today = totals(db, startOfUtcDay(now));
  const all = totals(db, "1970-01-01");
  return {
    hbarBalance: live.hbar,
    usdcBalance: live.usdc,
    hbarUsd: live.hbarUsd,
    revenue24hHbar: Number(d24.earnedTinybar) / TINY,
    cost24hHbar: Number(d24.spentTinybar) / TINY,
    requests24h: d24.earnCount + countKind(db, "decision", iso(86_400_000, now), "free %"),
    spentTodayHbar: Number(today.spentTinybar) / TINY,
    totalSpentHbar: Number(all.spentTinybar) / TINY,
    spendCapTotalHbar,
    swapsToday: countKind(db, "swap", startOfUtcDay(now)),
  };
}

/** Live books: balances from the network, everything else from the ledger. */
export async function liveBooks(c: Config, client: Client, db: DB): Promise<BooksState> {
  const [b, px, fees] = await Promise.all([
    balances(client, c.HEDERA_ACCOUNT_ID!, c.HEDERA_NETWORK),
    hbarUsd(c.HEDERA_NETWORK),
    feesPaid(c.HEDERA_NETWORK, c.HEDERA_ACCOUNT_ID!).catch(() => 0),
  ]);
  const books = booksFromLedger(db, { hbar: b.hbar, usdc: b.usdc, hbarUsd: px }, c.SPEND_CAP_HBAR_TOTAL);
  // network fees are real costs too: they count toward runway and the price floor, not the spend caps
  return { ...books, cost24hHbar: books.cost24hHbar + fees };
}
