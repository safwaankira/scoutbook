import { describe, expect, it } from "vitest";
import { assertMessageSize, listEvents, openDb, record, totals, type TopicWriter } from "../src/ledger/index.js";
import { booksFromLedger } from "../src/state.js";

const okTopic = (): TopicWriter & { msgs: string[] } => { const msgs: string[] = []; return { msgs, submit: async (m) => { msgs.push(m); return { sequence: msgs.length }; } }; };

describe("ledger", () => {
  it("stores the row and the HCS sequence", async () => {
    const db = openDb(":memory:"); const t = okTopic();
    const e = await record({ kind: "earn", memo: "sale", amountTinybar: "5000000", token: "HBAR", counterparty: "0.0.9", txId: "0.0.9@1.2" }, { db, topic: t });
    expect(e.hcsSeq).toBe(1);
    expect(JSON.parse(t.msgs[0])).toMatchObject({ v: 1, kind: "earn", amt: "5000000", cp: "0.0.9" });
    expect(listEvents(db)[0].hcsSeq).toBe(1);
  });
  it("keeps the row when HCS fails", async () => {
    const db = openDb(":memory:");
    await record({ kind: "spend", memo: "x" }, { db, topic: { submit: async () => { throw new Error("down"); } } });
    expect(listEvents(db)[0].hcsSeq).toBeNull();
  });
  it("sums earn and spend separately", async () => {
    const db = openDb(":memory:");
    await record({ kind: "earn", memo: "a", amountTinybar: "100", token: "HBAR" }, { db });
    await record({ kind: "earn", memo: "b", amountTinybar: "50", token: "HBAR" }, { db });
    await record({ kind: "spend", memo: "c", amountTinybar: "30", token: "HBAR" }, { db });
    await record({ kind: "earn", memo: "usdc", amountTinybar: "999", token: "USDC" }, { db });
    expect(totals(db, "1970-01-01")).toEqual({ earnedTinybar: "150", spentTinybar: "30", earnCount: 2 });
  });
  it("rejects HCS messages over 1000 bytes", () => {
    expect(() => assertMessageSize("x".repeat(1001))).toThrow(/too large/);
    expect(() => assertMessageSize("x".repeat(1000))).not.toThrow();
  });
  it("builds books from the ledger", async () => {
    const db = openDb(":memory:");
    await record({ kind: "earn", memo: "a", amountTinybar: "10000000", token: "HBAR" }, { db });
    await record({ kind: "spend", memo: "b", amountTinybar: "5000000", token: "HBAR" }, { db });
    await record({ kind: "swap", memo: "s" }, { db });
    const b = booksFromLedger(db, { hbar: 10, usdc: 1, hbarUsd: 0.2 }, 20);
    expect(b).toMatchObject({ revenue24hHbar: 0.1, cost24hHbar: 0.05, requests24h: 1, spentTodayHbar: 0.05, totalSpentHbar: 0.05, swapsToday: 1 });
  });
  it("counts USDC sales as revenue at the current price", async () => {
    const db = openDb(":memory:");
    await record({ kind: "earn", memo: "x402 sale", amountTinybar: "10000", token: "USDC" }, { db }); // 0.01 USDC
    const b = booksFromLedger(db, { hbar: 10, usdc: 1, hbarUsd: 0.05 }, 20);
    expect(b.revenue24hHbar).toBeCloseTo(0.2);
    expect(b.requests24h).toBe(1);
  });
});
