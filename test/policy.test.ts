import { describe, expect, it } from "vitest";
import * as B from "../src/policy/books.js";

const base: B.BooksState = { hbarBalance: 50, usdcBalance: 1, hbarUsd: 0.2, revenue24hHbar: 1, cost24hHbar: 0.1, requests24h: 10, spentTodayHbar: 0, totalSpentHbar: 1, spendCapTotalHbar: 20, swapsToday: 0 };
const s = (o: Partial<B.BooksState> = {}) => ({ ...base, ...o });

describe("mode", () => {
  it("normal with a long runway", () => expect(B.mode(s())).toBe("normal"));
  it("frugal just under 3 days of runway", () => {
    // total $11; cost $/day = 0.2*x → runway 2.9 → x = 11/(0.2*2.9)
    expect(B.mode(s({ cost24hHbar: 11 / (0.2 * 2.9) }))).toBe("frugal");
  });
  it("normal just over 3 days", () => expect(B.mode(s({ cost24hHbar: 11 / (0.2 * 3.1) }))).toBe("normal"));
  it("shutdown below $0.50", () => expect(B.mode(s({ hbarBalance: 1, usdcBalance: 0.29 }))).toBe("shutdown"));
  it("normal at $0.51", () => expect(B.mode(s({ hbarBalance: 1, usdcBalance: 0.31, cost24hHbar: 0 }))).toBe("normal"));
  it("shutdown at the total spend cap", () => expect(B.mode(s({ totalSpentHbar: 20 }))).toBe("shutdown"));
});

describe("runwayDays", () => {
  it("uses a floor of $0.01/day", () => expect(B.runwayDays(s({ cost24hHbar: 0 }))).toBeCloseTo(1100));
});

describe("prices", () => {
  it("base prices when quiet", () => expect(B.prices(s({ hbarUsd: 0.05 }))).toEqual({ verdictHbar: 0.25, feedHbar: 0.05, verdictUsdc: 0.01, feedUsdc: 0.003 }));
  it("busy multiplier above 50 requests", () => expect(B.prices(s({ requests24h: 51, cost24hHbar: 0 })).verdictHbar).toBe(0.375));
  it("frugal multiplier", () => expect(B.prices(s({ cost24hHbar: 11 / (0.2 * 2.9), requests24h: 10 })).feedHbar).toBeGreaterThan(0.05));
  it("fixed overheads are not loaded onto each call", () => expect(B.prices(s({ cost24hHbar: 9, requests24h: 1, hbarBalance: 5000 })).verdictHbar).toBe(0.25));
  it("never below 1.2x the marginal cost of a call", () => {
    for (const st of [s(), s({ requests24h: 0 }), s({ hbarUsd: 5 })]) {
      const p = B.prices(st);
      expect(p.verdictHbar).toBeGreaterThanOrEqual(B.COST_FLOOR_MARGIN * B.MARGINAL_COST_HBAR.verdict);
      expect(p.verdictUsdc).toBeGreaterThanOrEqual(B.COST_FLOOR_MARGIN * B.MARGINAL_COST_HBAR.verdict * st.hbarUsd - 1e-4);
    }
  });
  it("USDC floor follows the HBAR price", () => expect(B.prices(s({ hbarUsd: 5 })).verdictUsdc).toBe(0.72));
  it("capped at MAX_PRICE_HBAR", () => expect(B.prices(s({ requests24h: 999, cost24hHbar: 100, hbarBalance: 0.1, usdcBalance: 1 })).verdictHbar).toBeLessThanOrEqual(B.MAX_PRICE_HBAR));
  it("still prices in shutdown", () => expect(B.prices(s({ totalSpentHbar: 20 })).verdictHbar).toBeGreaterThan(0));
});

describe("approveSpend", () => {
  const req = { amountHbar: 0.1, purpose: "input", payee: "x" };
  it("approves a small spend", () => expect(B.approveSpend(s(), req)).toEqual({ ok: true }));
  it("rejects a bad amount", () => expect(B.approveSpend(s(), { ...req, amountHbar: 0 })).toEqual({ ok: false, reason: "bad amount" }));
  it("rejects in shutdown", () => expect(B.approveSpend(s({ totalSpentHbar: 20 }), req)).toEqual({ ok: false, reason: "shutdown" }));
  it("rejects over the daily cap", () => expect(B.approveSpend(s({ spentTodayHbar: 1.95 }), req)).toEqual({ ok: false, reason: "daily cap" }));
  it("frugal daily cap is lower", () => expect(B.approveSpend(s({ cost24hHbar: 11 / (0.2 * 2.9), spentTodayHbar: 0.45 }), req)).toEqual({ ok: false, reason: "daily cap" }));
  it("rejects over the total cap", () => expect(B.approveSpend(s({ totalSpentHbar: 19.95 }), req)).toEqual({ ok: false, reason: "total cap" }));
});

describe("approveSwap", () => {
  const p = { direction: "HBAR_TO_USDC" as const, amountHbar: 2, slippageBps: 50 };
  const short = s({ usdcBalance: 0, cost24hHbar: 2 }); // target $1.20
  it("approves a top-up toward the runway target", () => expect(B.approveSwap(short, p)).toEqual({ ok: true }));
  it("rejects in shutdown", () => expect(B.approveSwap(s({ totalSpentHbar: 20 }), p)).toEqual({ ok: false, reason: "shutdown" }));
  it("rejects after two swaps today", () => expect(B.approveSwap({ ...short, swapsToday: 2 }, p)).toEqual({ ok: false, reason: "swap limit" }));
  it("rejects too big", () => expect(B.approveSwap(short, { ...p, amountHbar: 6 })).toEqual({ ok: false, reason: "too big" }));
  it("rejects high slippage", () => expect(B.approveSwap(short, { ...p, slippageBps: 150 })).toEqual({ ok: false, reason: "slippage" }));
  it("rejects more than 25% of HBAR", () => expect(B.approveSwap({ ...short, hbarBalance: 6 }, p)).toEqual({ ok: false, reason: "share" }));
  it("rejects when the target is met", () => expect(B.approveSwap(s({ usdcBalance: 5, cost24hHbar: 2 }), p)).toEqual({ ok: false, reason: "target met" }));
  it("keeps a minimum USDC runway before costs exist", () => expect(B.usdcTarget(s({ cost24hHbar: 0 }))).toBe(B.MIN_USDC_RUNWAY_USD));
  it("rejects USDC→HBAR that dips below target", () => expect(B.approveSwap(s({ usdcBalance: 1.3, cost24hHbar: 2 }), { ...p, direction: "USDC_TO_HBAR" })).toEqual({ ok: false, reason: "below target" }));
  it("rejects a zero amount", () => expect(B.approveSwap(short, { ...p, amountHbar: 0 })).toEqual({ ok: false, reason: "bad amount" }));
});

describe("explain", () => {
  it("includes mode and prices", () => expect(B.explain(s())).toMatch(/^mode=normal .*price=0.25\/0.05/));
});

import { approveUsdcSpend, pricesAgree, DAILY_USDC_INPUT_CAP } from "../src/policy/books.js";
import { extractPrice } from "../src/treasury/index.js";
describe("paid oracle guardrails", () => {
  it("agrees within 3%, refuses beyond", () => {
    expect(pricesAgree(0.0444, 0.0450)).toBe(true);
    expect(pricesAgree(0.0444, 0.0500)).toBe(false);
    expect(pricesAgree(0, 0.05)).toBe(false);
  });
  it("caps USDC inputs per day and by balance", () => {
    const s = { hbarBalance: 30, usdcBalance: 0.2, hbarUsd: 0.044, revenue24hHbar: 0, cost24hHbar: 1, requests24h: 0, spentTodayHbar: 0, totalSpentHbar: 0, spendCapTotalHbar: 20, swapsToday: 0 };
    expect(approveUsdcSpend(s, { amountUsdc: 0.005, spentTodayUsdc: 0 }).ok).toBe(true);
    expect(approveUsdcSpend(s, { amountUsdc: 0.005, spentTodayUsdc: DAILY_USDC_INPUT_CAP }).ok).toBe(false);
    expect(approveUsdcSpend({ ...s, usdcBalance: 0.001 }, { amountUsdc: 0.005, spentTodayUsdc: 0 }).ok).toBe(false);
  });
  it("finds the price in nested oracle JSON", () => {
    expect(extractPrice({ pair: "HBAR-USDC", result: { median: "0.0443" } })).toBeCloseTo(0.0443);
    expect(extractPrice({ nothing: 1 })).toBeNull();
  });
});

import { factLine } from "../src/treasury/index.js";
describe("treasury facts", () => {
  it("writes exact balances, not adjectives", () => {
    const s = { hbarBalance: 35.3, usdcBalance: 0.2179, hbarUsd: 0.04619, revenue24hHbar: 0, cost24hHbar: 2.4, requests24h: 0, spentTodayHbar: 0, totalSpentHbar: 0, spendCapTotalHbar: 20, swapsToday: 0 };
    expect(factLine(s)).toBe("USDC $0.2179 vs $0.3326 target, 35.3 HBAR at $0.04619");
  });
});
