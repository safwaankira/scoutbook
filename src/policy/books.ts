// The books: every money decision the agent makes passes through these pure functions.
// The model may propose a spend or a swap; only this file can approve it. No I/O here.

export const BASE_PRICE_VERDICT_HBAR = 0.05;
export const BASE_PRICE_FEED_HBAR = 0.02;
export const MAX_PRICE_HBAR = 1;
export const COST_FLOOR_MARGIN = 1.2;
export const BUSY_REQUESTS_24H = 50;
export const BUSY_MULTIPLIER = 1.5;
export const FRUGAL_MULTIPLIER = 1.25;
export const MIN_BALANCE_USD = 0.5;
export const FRUGAL_RUNWAY_DAYS = 3;
export const DAILY_SPEND_CAP_HBAR = { normal: 2, frugal: 0.5, shutdown: 0 } as const;
export const MAX_SWAP_HBAR = 5;
export const MAX_SWAP_SHARE = 0.25;
export const MAX_SWAPS_PER_DAY = 2;
export const MAX_SLIPPAGE_BPS = 100;
export const USDC_RUNWAY_TARGET_DAYS = 3;
export const MIN_USDC_RUNWAY_USD = 0.15; // keep at least this much in USDC even before costs build up

export type Mode = "normal" | "frugal" | "shutdown";

export interface BooksState {
  hbarBalance: number;
  usdcBalance: number;
  hbarUsd: number;
  revenue24hHbar: number;
  cost24hHbar: number;
  requests24h: number;
  spentTodayHbar: number;
  totalSpentHbar: number;
  spendCapTotalHbar: number;
  swapsToday: number;
}

export type Decision = { ok: true } | { ok: false; reason: string };

export const totalUsd = (s: BooksState) => s.hbarBalance * s.hbarUsd + s.usdcBalance;

export function runwayDays(s: BooksState): number {
  return totalUsd(s) / Math.max(s.cost24hHbar * s.hbarUsd, 0.01);
}

export function mode(s: BooksState): Mode {
  if (totalUsd(s) < MIN_BALANCE_USD || s.totalSpentHbar >= s.spendCapTotalHbar) return "shutdown";
  if (runwayDays(s) < FRUGAL_RUNWAY_DAYS) return "frugal";
  return "normal";
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function prices(s: BooksState): { verdictHbar: number; feedHbar: number } {
  const m = mode(s);
  const floor = (COST_FLOOR_MARGIN * s.cost24hHbar) / Math.max(s.requests24h, 1);
  const adjust = (base: number) => {
    let p = base;
    if (s.requests24h > BUSY_REQUESTS_24H) p *= BUSY_MULTIPLIER;
    if (m === "frugal") p *= FRUGAL_MULTIPLIER;
    p = Math.max(p, floor);
    return round4(Math.min(p, MAX_PRICE_HBAR));
  };
  return { verdictHbar: adjust(BASE_PRICE_VERDICT_HBAR), feedHbar: adjust(BASE_PRICE_FEED_HBAR) };
}

/** USDC inputs (e.g. a paid price oracle) have their own hard daily cap, in USDC. */
export const DAILY_USDC_INPUT_CAP = 0.05;
/** The treasury will not swap when the paid oracle and the DEX disagree by more than this. */
export const MAX_PRICE_DIVERGENCE_BPS = 300;

export function approveUsdcSpend(s: BooksState, req: { amountUsdc: number; spentTodayUsdc: number }): Decision {
  if (!(req.amountUsdc > 0)) return { ok: false, reason: "bad amount" };
  if (mode(s) === "shutdown") return { ok: false, reason: "shutdown" };
  if (req.spentTodayUsdc + req.amountUsdc > DAILY_USDC_INPUT_CAP) return { ok: false, reason: "daily USDC cap" };
  if (req.amountUsdc > s.usdcBalance) return { ok: false, reason: "not enough USDC" };
  return { ok: true };
}

/** Oracle vs DEX: true when the two prices agree closely enough to trade on. */
export function pricesAgree(oracleUsdPerHbar: number, dexUsdcPerHbar: number): boolean {
  if (!(oracleUsdPerHbar > 0) || !(dexUsdcPerHbar > 0)) return false;
  return (Math.abs(oracleUsdPerHbar - dexUsdcPerHbar) / oracleUsdPerHbar) * 10_000 <= MAX_PRICE_DIVERGENCE_BPS;
}

export function approveSpend(s: BooksState, req: { amountHbar: number; purpose: string; payee: string }): Decision {
  const m = mode(s);
  if (!(req.amountHbar > 0)) return { ok: false, reason: "bad amount" };
  if (m === "shutdown") return { ok: false, reason: "shutdown" };
  if (s.spentTodayHbar + req.amountHbar > DAILY_SPEND_CAP_HBAR[m]) return { ok: false, reason: "daily cap" };
  if (s.totalSpentHbar + req.amountHbar > s.spendCapTotalHbar) return { ok: false, reason: "total cap" };
  return { ok: true };
}

export type SwapProposal = { direction: "HBAR_TO_USDC" | "USDC_TO_HBAR"; amountHbar: number; slippageBps: number };

export const usdcTarget = (s: BooksState) => Math.max(USDC_RUNWAY_TARGET_DAYS * s.cost24hHbar * s.hbarUsd, MIN_USDC_RUNWAY_USD);

export function approveSwap(s: BooksState, p: SwapProposal): Decision {
  if (mode(s) === "shutdown") return { ok: false, reason: "shutdown" };
  if (!(p.amountHbar > 0)) return { ok: false, reason: "bad amount" };
  if (s.swapsToday >= MAX_SWAPS_PER_DAY) return { ok: false, reason: "swap limit" };
  if (p.amountHbar > MAX_SWAP_HBAR) return { ok: false, reason: "too big" };
  if (p.slippageBps > MAX_SLIPPAGE_BPS) return { ok: false, reason: "slippage" };
  const target = usdcTarget(s);
  if (p.direction === "HBAR_TO_USDC") {
    if (p.amountHbar > MAX_SWAP_SHARE * s.hbarBalance) return { ok: false, reason: "share" };
    if (s.usdcBalance >= target) return { ok: false, reason: "target met" };
  } else if (s.usdcBalance - p.amountHbar * s.hbarUsd < target) {
    return { ok: false, reason: "below target" };
  }
  return { ok: true };
}

export function explain(s: BooksState): string {
  const p = prices(s);
  const m = mode(s);
  const r = runwayDays(s);
  return `mode=${m} runway=${r > 999 ? ">999" : r.toFixed(1)}d price=${p.verdictHbar}/${p.feedHbar} HBAR cap=${DAILY_SPEND_CAP_HBAR[m]} HBAR/day`;
}
