// HTTP surface: free dashboard + state, paid feed and verdict over x402 on Hedera.
import { Hono } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { PaymentOption } from "@x402/core/http";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { HBAR_ASSET_ID } from "@x402/hedera";
import { caip2, facilitatorUrl, hashscan, USDC, type Config } from "./config.js";
import { bazaar, FEED_DESCRIPTION, FEED_EXAMPLE, VERDICT_DESCRIPTION, VERDICT_EXAMPLE } from "./discovery.js";
import { listEvents, record, type DB, type TopicWriter } from "./ledger/index.js";
import { topicMessages } from "./hedera.js";
import { explain, mode, prices, type BooksState, type Prices } from "./policy/books.js";
import { readPage, verdict, type PaidChat } from "./scanner/verdict.js";
import type { Ranked } from "./scanner/rank.js";
import { dashboardHtml } from "./web/dashboard.js";
import { ensProfile } from "./ens.js";

const FREE_PER_IP = 3;

export interface AppDeps {
  c: Config;
  db: DB;
  topic?: TopicWriter;
  books: () => Promise<BooksState>;
  feed: () => { items: Ranked[]; at: string | null; errors: string[] };
  health: () => Record<string, { ok: boolean; detail: string; at: string }>;
  lastTreasury: () => unknown;
  /** Buys inference from another agent for paid verdicts (see src/buyer/inference.ts). */
  paidChat?: PaidChat;
  /** Set false in tests to skip the x402 middleware. */
  payments?: boolean;
}

const tiny = (hbar: number) => String(Math.round(hbar * 1e8));

export function buildApp(d: AppDeps) {
  const { c } = d;
  const app = new Hono();
  const net = caip2(c);
  let cachedBooks: { at: number; s: BooksState } | null = null;
  const books = async () => {
    if (!cachedBooks || Date.now() - cachedBooks.at > 30_000) cachedBooks = { at: Date.now(), s: await d.books() };
    return cachedBooks.s;
  };

  if (d.payments !== false) {
    const facilitator = new HTTPFacilitatorClient({
      url: facilitatorUrl(c),
      ...(c.FACILITATOR_API_KEY
        ? { createAuthHeaders: async () => { const h = { "X-Api-Key": c.FACILITATOR_API_KEY! }; return { verify: h, settle: h, supported: h }; } }
        : {}),
    });
    const server = new x402ResourceServer(facilitator).register(net, new ExactHederaScheme());
    const usdcId = USDC[c.HEDERA_NETWORK];
    server.onAfterSettle(async (ctx) => {
      const r = ctx.result;
      if (!r.success) return;
      const req = (ctx as unknown as { requirements?: { amount?: string; asset?: string } }).requirements;
      const token = req?.asset === usdcId ? "USDC" : "HBAR"; // USDC amounts are stored in micro-USDC
      await record({ kind: "earn", memo: "x402 sale", amountTinybar: r.amount ?? req?.amount ?? "0", token, counterparty: r.payer ?? null, txId: r.transaction }, { db: d.db, topic: d.topic });
    });
    const micro = (n: number) => String(Math.round(n * 10 ** USDC.decimals));
    const payTo = c.HEDERA_ACCOUNT_ID ?? "0.0.0";
    // Each route takes HBAR or USDC; the buyer picks whichever it holds.
    const options = (hbarKey: keyof Prices, usdcKey: keyof Prices): PaymentOption[] => [
      { scheme: "exact", network: net as PaymentOption["network"], payTo, price: async () => ({ asset: HBAR_ASSET_ID, amount: tiny(prices(await books())[hbarKey]) }) },
      { scheme: "exact", network: net as PaymentOption["network"], payTo, price: async () => ({ asset: usdcId, amount: micro(prices(await books())[usdcKey]) }) },
    ];
    // Unpaid callers get the price, what the call returns, and the free trial, not an empty body.
    const unpaid = (kind: "feed" | "verdict") => async () => ({
      contentType: "application/json",
      body: {
        service: "Scoutbook",
        description: kind === "feed" ? FEED_DESCRIPTION : VERDICT_DESCRIPTION,
        prices: await books().then(prices).catch(() => null),
        pay: "x402 v2, exact scheme on " + net + ", HBAR or USDC, settled by " + facilitatorUrl(c),
        freeTrial: kind === "verdict" ? { method: "POST", url: `${c.PUBLIC_URL}/api/try-verdict`, limit: "3 per hour per IP, 10 per hour shared" } : { method: "GET", url: `${c.PUBLIC_URL}/api/state`, field: "preview" },
        example: kind === "feed" ? FEED_EXAMPLE : VERDICT_EXAMPLE,
        agentCard: `${c.PUBLIC_URL}/.well-known/agent-card.json`,
      },
    });
    app.use(
      paymentMiddleware(
        {
          "GET /api/feed": { accepts: options("feedHbar", "feedUsdc"), resource: `${c.PUBLIC_URL}/api/feed`, description: FEED_DESCRIPTION, mimeType: "application/json", serviceName: "Scoutbook", tags: ["hackathons", "bounties", "crypto", "contests"], extensions: bazaar("feed"), unpaidResponseBody: unpaid("feed") },
          "POST /api/verdict": { accepts: options("verdictHbar", "verdictUsdc"), resource: `${c.PUBLIC_URL}/api/verdict`, description: VERDICT_DESCRIPTION, mimeType: "application/json", serviceName: "Scoutbook", tags: ["hackathons", "bounties", "due-diligence", "crypto"], extensions: bazaar("verdict"), unpaidResponseBody: unpaid("verdict") },
        },
        server,
      ),
    );
  }

  // The ledger shown to people is read back from the public HCS topic (the source of truth), newest first.
  // Local-only rows (free-tier verdict counts, which are not published to save fees) are merged in.
  let ledgerCache: { at: number; rows: unknown[] } | null = null;
  async function publicLedger() {
    if (ledgerCache && Date.now() - ledgerCache.at < 20_000) return ledgerCache.rows;
    type M = { seq: number; at: string; id: string; ts: string; kind: string; amt: string; tok: string; cp: string | null; tx: string | null; memo: string };
    const fromHcs = c.HCS_LEDGER_TOPIC_ID ? ((await topicMessages(c.HEDERA_NETWORK, c.HCS_LEDGER_TOPIC_ID, 40).catch(() => [])) as M[]) : [];
    const rows = fromHcs.reverse().map((m) => ({ id: m.id, ts: m.ts, kind: m.kind, amountTinybar: m.amt, token: m.tok, counterparty: m.cp, txId: m.tx, memo: m.memo, hcsSeq: m.seq, txUrl: m.tx ? hashscan(c.HEDERA_NETWORK, "transaction", m.tx) : null }));
    const seen = new Set(rows.map((r) => r.id));
    const local = listEvents(d.db, 40).filter((e) => !seen.has(e.id)).map((e) => ({ ...e, txUrl: e.txId ? hashscan(c.HEDERA_NETWORK, "transaction", e.txId) : null }));
    const merged = [...rows, ...local].sort((a, b) => (a.ts < b.ts ? 1 : -1)).slice(0, 30);
    ledgerCache = { at: Date.now(), rows: merged };
    return merged;
  }

  app.get("/", (ctx) => ctx.html(dashboardHtml(c)));

  app.get("/api/state", async (ctx) => {
    let s: BooksState | null = null;
    let err: string | null = null;
    try { s = await books(); } catch (e) { err = (e as Error).message; }
    const f = d.feed();
    return ctx.json({
      agent: { account: c.HEDERA_ACCOUNT_ID ?? null, network: c.HEDERA_NETWORK, ens: c.ENS_NAME, topic: c.HCS_LEDGER_TOPIC_ID ?? null, topicUrl: c.HCS_LEDGER_TOPIC_ID ? hashscan(c.HEDERA_NETWORK, "topic", c.HCS_LEDGER_TOPIC_ID) : null },
      books: s, booksError: err,
      mode: s ? mode(s) : null, prices: s ? prices(s) : null, summary: s ? explain(s) : null,
      ledger: await publicLedger(),
      health: d.health(),
      treasury: d.lastTreasury(),
      preview: f.items.slice(0, 5).map(({ title, url, score, why, deadline }) => ({ title, url, score, why, deadline })),
      feedAt: f.at, feedSize: f.items.length,
    });
  });

  // How other agents find Scoutbook: ENSv2 records resolved live through the Universal Resolver.
  app.get("/api/ens", async (ctx) => {
    try { return ctx.json(await ensProfile(c)); }
    catch (e) { return ctx.json({ error: (e as Error).message }, 502); }
  });

  app.get("/api/feed", (ctx) => {
    const f = d.feed();
    return ctx.json({ at: f.at, count: f.items.length, errors: f.errors, items: f.items });
  });

  app.post("/api/verdict", async (ctx) => {
    const body = (await ctx.req.json().catch(() => ({}))) as { url?: string; text?: string };
    let text = String(body.text ?? "").slice(0, 12_000);
    try {
      if (!text && body.url) text = await readPage(String(body.url));
    } catch (e) {
      return ctx.json({ error: (e as Error).message }, 422);
    }
    if (text.length < 40) return ctx.json({ error: 'send {"url":"https://..."} or {"text":"the contest rules, 40+ characters"}' }, 400);
    // paid verdicts buy their inference from another agent; the free tier below does not spend
    const v = await verdict(text, { apiKey: c.DEEPSEEK_API_KEY, model: c.DEEPSEEK_MODEL, paidChat: d.paidChat });
    return ctx.json({ ...v, input: { url: body.url ?? null, chars: text.length }, at: new Date().toISOString() });
  });

  // Free tier for humans and judges: a few verdicts an hour, no wallet needed.
  let freeWindow = { start: Date.now(), used: 0 };
  const perIp = new Map<string, { start: number; used: number }>();
  const retryAfter = (start: number) => String(Math.max(1, Math.ceil((start + 3_600_000 - Date.now()) / 1000)));
  app.post("/api/try-verdict", async (ctx) => {
    const now = Date.now();
    // Fly sets fly-client-ip itself; x-forwarded-for is client-controlled, so it is never read.
    let sock: string | undefined;
    try { sock = getConnInfo(ctx).remote.address; } catch { /* no socket (tests) */ }
    const ip = ctx.req.header("fly-client-ip")?.trim() || sock || "unknown";
    for (const [k, w] of perIp) if (now - w.start > 3_600_000) perIp.delete(k);
    const mine = perIp.get(ip) ?? { start: now, used: 0 };
    if (mine.used >= FREE_PER_IP) {
      ctx.header("Retry-After", retryAfter(mine.start));
      return ctx.json({ error: `you have used your ${FREE_PER_IP} free verdicts this hour; try again later or pay per call at POST /api/verdict` }, 429);
    }
    if (now - freeWindow.start > 3_600_000) freeWindow = { start: now, used: 0 };
    if (freeWindow.used >= 10) {
      ctx.header("Retry-After", retryAfter(freeWindow.start));
      return ctx.json({ error: "free verdicts used up this hour; agents can pay per call at POST /api/verdict" }, 429);
    }
    mine.used++; perIp.set(ip, mine);
    freeWindow.used++;
    const body = (await ctx.req.json().catch(() => ({}))) as { url?: string; text?: string };
    let text = String(body.text ?? "").slice(0, 12_000);
    try { if (!text && body.url) text = await readPage(String(body.url)); } catch (e) { return ctx.json({ error: (e as Error).message }, 422); }
    if (text.length < 40) return ctx.json({ error: "paste a contest link or its rules (40+ characters)" }, 400);
    const v = await verdict(text, { apiKey: c.DEEPSEEK_API_KEY, model: c.DEEPSEEK_MODEL });
    await record({ kind: "decision", memo: `free verdict: ${v.call}` }, { db: d.db }); // local only, no HCS fee
    return ctx.json({ ...v, free: true, at: new Date().toISOString() });
  });

  app.get("/api/health", (ctx) => {
    const h = d.health();
    const ok = Object.values(h).every((x) => x.ok);
    return ctx.json({ ok, checks: h }, ok ? 200 : 503);
  });

  const agentCard = async () => {
    const p = await books().then(prices).catch(() => null);
    return {
      name: "Scoutbook", ens: c.ENS_NAME,
      description: "Finds and ranks open crypto hackathons, contests and bounties, and tells you whether one is worth entering. Pays its own way on Hedera.",
      url: c.PUBLIC_URL,
      payments: { protocol: "x402", version: 2, scheme: "exact", network: caip2(c), assets: [{ symbol: "HBAR", id: "0.0.0" }, { symbol: "USDC", id: USDC[c.HEDERA_NETWORK] }], payTo: c.HEDERA_ACCOUNT_ID ?? null, facilitator: facilitatorUrl(c) },
      skills: [
        { id: "feed", method: "GET", path: "/api/feed", description: FEED_DESCRIPTION, priceHbar: p?.feedHbar ?? null, priceUsdc: p?.feedUsdc ?? null, example: FEED_EXAMPLE },
        { id: "verdict", method: "POST", path: "/api/verdict", body: { url: "string" }, description: VERDICT_DESCRIPTION, priceHbar: p?.verdictHbar ?? null, priceUsdc: p?.verdictUsdc ?? null, freeTrial: "/api/try-verdict", example: VERDICT_EXAMPLE },
      ],
      ledger: c.HCS_LEDGER_TOPIC_ID ? hashscan(c.HEDERA_NETWORK, "topic", c.HCS_LEDGER_TOPIC_ID) : null,
    };
  };
  app.get("/.well-known/agent-card.json", async (ctx) => ctx.json(await agentCard()));
  // older A2A clients look here
  app.get("/.well-known/agent.json", async (ctx) => ctx.json(await agentCard()));

  app.get("/llms.txt", async (ctx) => {
    const p = await books().then(prices).catch(() => null);
    const price = (h?: number, u?: number) => (p ? `${h} HBAR or ${u} USDC` : "see /api/state");
    return ctx.text(`# Scoutbook

> An agent that hunts bounties for other agents, and pays its own way.

Pay per call with x402 v2 (exact scheme, ${caip2(c)}, HBAR or USDC). No API key, no signup.

- GET ${c.PUBLIC_URL}/api/feed (${price(p?.feedHbar, p?.feedUsdc)}): ${FEED_DESCRIPTION}
- POST ${c.PUBLIC_URL}/api/verdict {"url": "https://..."} (${price(p?.verdictHbar, p?.verdictUsdc)}): ${VERDICT_DESCRIPTION}
- POST ${c.PUBLIC_URL}/api/try-verdict {"url": "https://..."}: free trial of the verdict, 3 an hour per IP (10 an hour shared)
- GET ${c.PUBLIC_URL}/api/state: free books, prices, ledger, health and a 5-item feed preview
- Agent card: ${c.PUBLIC_URL}/.well-known/agent-card.json
- ENS: ${c.ENS_NAME} (ENSv2, Sepolia) with feed., verdict. and treasury. subnames; ENSIP-26 agent-endpoint[web] records point here. Live lookup: GET ${c.PUBLIC_URL}/api/ens

## Example verdict response

${JSON.stringify(VERDICT_EXAMPLE, null, 2)}
`);
  });

  return app;
}
