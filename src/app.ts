// HTTP surface: free dashboard + state, paid feed and verdict over x402 on Hedera.
import { Hono } from "hono";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { HBAR_ASSET_ID } from "@x402/hedera";
import { caip2, facilitatorUrl, hashscan, type Config } from "./config.js";
import { listEvents, record, type DB, type TopicWriter } from "./ledger/index.js";
import { topicMessages } from "./hedera.js";
import { explain, mode, prices, type BooksState } from "./policy/books.js";
import { readPage, verdict, type PaidChat } from "./scanner/verdict.js";
import type { Ranked } from "./scanner/rank.js";
import { dashboardHtml } from "./web/dashboard.js";
import { ensProfile } from "./ens.js";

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
    server.onAfterSettle(async (ctx) => {
      const r = ctx.result;
      if (!r.success) return;
      const req = (ctx as unknown as { requirements?: { amount?: string } }).requirements;
      await record({ kind: "earn", memo: "x402 sale", amountTinybar: r.amount ?? req?.amount ?? "0", token: "HBAR", counterparty: r.payer ?? null, txId: r.transaction }, { db: d.db, topic: d.topic });
    });
    const price = (which: "verdictHbar" | "feedHbar") => async () => ({ asset: HBAR_ASSET_ID, amount: tiny(prices(await books())[which]) });
    app.use(
      paymentMiddleware(
        {
          "GET /api/feed": { accepts: { scheme: "exact", network: net, payTo: c.HEDERA_ACCOUNT_ID ?? "0.0.0", price: price("feedHbar") }, description: "Ranked open crypto contests and bounties, refreshed hourly", mimeType: "application/json", serviceName: "Scoutbook" },
          "POST /api/verdict": { accepts: { scheme: "exact", network: net, payTo: c.HEDERA_ACCOUNT_ID ?? "0.0.0", price: price("verdictHbar") }, description: "Enter-or-skip verdict on one contest, with quoted evidence", mimeType: "application/json", serviceName: "Scoutbook" },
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
  app.post("/api/try-verdict", async (ctx) => {
    if (Date.now() - freeWindow.start > 3_600_000) freeWindow = { start: Date.now(), used: 0 };
    if (freeWindow.used >= 10) return ctx.json({ error: "free verdicts used up this hour; agents can pay per call at POST /api/verdict" }, 429);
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

  app.get("/.well-known/agent-card.json", async (ctx) => {
    const p = await books().then(prices).catch(() => null);
    return ctx.json({
      name: "Scoutbook", ens: c.ENS_NAME,
      description: "Finds and ranks open crypto contests and bounties. Pays its own way on Hedera.",
      url: c.PUBLIC_URL,
      payments: { protocol: "x402", network: caip2(c), asset: "HBAR", payTo: c.HEDERA_ACCOUNT_ID ?? null },
      skills: [
        { id: "feed", method: "GET", path: "/api/feed", priceHbar: p?.feedHbar ?? null },
        { id: "verdict", method: "POST", path: "/api/verdict", body: { url: "string" }, priceHbar: p?.verdictHbar ?? null },
      ],
      ledger: c.HCS_LEDGER_TOPIC_ID ? hashscan(c.HEDERA_NETWORK, "topic", c.HCS_LEDGER_TOPIC_ID) : null,
    });
  });

  app.get("/llms.txt", (ctx) => ctx.text(`# Scoutbook\n\n> An agent that hunts bounties for other agents, and pays its own way.\n\n- GET ${c.PUBLIC_URL}/api/feed — ranked open contests (x402, HBAR on ${caip2(c)})\n- POST ${c.PUBLIC_URL}/api/verdict {"url": "..."} — enter/skip with quoted evidence (x402)\n- GET ${c.PUBLIC_URL}/api/state — free: books, prices, ledger, health\n- ENS: ${c.ENS_NAME} (ENSv2, Sepolia) with feed., verdict. and treasury. subnames; ENSIP-26 agent-endpoint[web] records point here. Live lookup: GET ${c.PUBLIC_URL}/api/ens\n`));

  return app;
}
