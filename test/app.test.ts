import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb, record } from "../src/ledger/index.js";

const c = loadConfig({ HEDERA_PRIVATE_KEY: "a".repeat(64), HEDERA_ACCOUNT_ID: "0.0.1234", HCS_LEDGER_TOPIC_ID: "0.0.99" });
const books = async () => ({ hbarBalance: 10, usdcBalance: 1, hbarUsd: 0.2, revenue24hHbar: 0, cost24hHbar: 0, requests24h: 0, spentTodayHbar: 0, totalSpentHbar: 0, spendCapTotalHbar: 20, swapsToday: 0 });

describe("app", async () => {
  const db = openDb(":memory:");
  await record({ kind: "earn", memo: "sale", amountTinybar: "5000000", token: "HBAR", txId: "0.0.5@1.2" }, { db });
  const app = buildApp({ c, db, books, payments: false, feed: () => ({ items: [], at: null, errors: [] }), health: () => ({ mirror: { ok: true, detail: "ok", at: "x" } }), lastTreasury: () => null });

  it("serves the dashboard", async () => {
    const r = await app.request("/");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Scoutbook");
  });
  it("state has books, prices and ledger with hashscan links", async () => {
    const j = (await (await app.request("/api/state")).json()) as any;
    expect(j.mode).toBe("normal");
    expect(j.prices.verdictHbar).toBe(0.25);
    expect(j.ledger[0].txUrl).toBe("https://hashscan.io/testnet/transaction/0.0.5@1.2");
    expect(j.agent.topicUrl).toContain("/topic/0.0.99");
  });
  it("agent card lists both skills with live prices", async () => {
    const j = (await (await app.request("/.well-known/agent-card.json")).json()) as any;
    expect(j.skills.map((s: any) => s.id)).toEqual(["feed", "verdict"]);
    expect(j.payments.network).toBe("hedera:testnet");
    expect(j.payments.assets.map((a: any) => a.symbol)).toEqual(["HBAR", "USDC"]);
    expect(j.skills[1].example.call).toBe("MAYBE");
  });
  it("agent.json is an alias of the agent card", async () => {
    const a = await (await app.request("/.well-known/agent.json")).json();
    const b = await (await app.request("/.well-known/agent-card.json")).json();
    expect(a).toEqual(b);
  });
  it("llms.txt shows prices and an example response", async () => {
    const t = await (await app.request("/llms.txt")).text();
    expect(t).toMatch(/HBAR or [0-9.]+ USDC/);
    expect(t).toContain("Example verdict response");
  });
  it("try-verdict needs input", async () => {
    const r = await app.request("/api/try-verdict", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    expect(r.status).toBe(400);
  });
  it("paid routes return 402 when payments are on", async () => {
    const paid = buildApp({ c, db, books, feed: () => ({ items: [], at: null, errors: [] }), health: () => ({}), lastTreasury: () => null });
    const r = await paid.request("/api/feed");
    expect([402, 500]).toContain(r.status); // 500 only if the facilitator can't be reached from the test runner
    if (r.status === 402) {
      const req = JSON.parse(Buffer.from(r.headers.get("payment-required")!, "base64").toString());
      expect(req.resource.url.startsWith(c.PUBLIC_URL)).toBe(true);
      expect(req.accepts.map((a: any) => a.asset)).toEqual(["0.0.0", "0.0.429274"]);
      expect(req.extensions?.bazaar?.info?.input?.method).toBe("GET");
    }
  });
});

import { dashboardHtml } from "../src/web/dashboard.js";
describe("dashboard", () => {
  it("ships a script that parses", () => {
    const js = dashboardHtml({ ENS_NAME: "scoutbook.eth" } as never).split("<script>")[1].split("</script>")[0];
    expect(() => new Function(js)).not.toThrow();
  });
});

describe("free verdict limits", () => {
  const mk = () => buildApp({ c, db: openDb(":memory:"), books, payments: false, feed: () => ({ items: [], at: null, errors: [] }), health: () => ({}), lastTreasury: () => null });
  const hit = (app: ReturnType<typeof mk>, headers: Record<string, string> = {}) =>
    app.request("/api/try-verdict", { method: "POST", body: "{}", headers: { "content-type": "application/json", ...headers } });

  it("limits each fly-client-ip to 3 an hour, with Retry-After, and ignores x-forwarded-for", async () => {
    const app = mk();
    for (let i = 0; i < 3; i++) expect((await hit(app, { "fly-client-ip": "1.1.1.1", "x-forwarded-for": `9.9.9.${i}` })).status).toBe(400);
    const r = await hit(app, { "fly-client-ip": "1.1.1.1", "x-forwarded-for": "8.8.8.8" });
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await hit(app, { "fly-client-ip": "2.2.2.2" })).status).toBe(400); // other IPs unaffected
  });
  it("keeps the global cap of 10 an hour", async () => {
    const app = mk();
    for (let i = 0; i < 10; i++) expect((await hit(app, { "fly-client-ip": `3.3.3.${i}` })).status).toBe(400);
    const r = await hit(app, { "fly-client-ip": "3.3.3.99" });
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
  });
});
