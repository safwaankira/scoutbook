import { serve } from "@hono/node-server";
import { config, loadConfig } from "./config.js";
import { stripPrefix, testnetEnv } from "./testnet.js";
import { buildApp } from "./app.js";
import { agentClient, HederaTopicWriter } from "./hedera.js";
import { openDb } from "./ledger/index.js";
import { agentJobs } from "./loop.js";
import { rhizoChat } from "./buyer/inference.js";

const c = config();
const db = openDb(c.DB_PATH);
const client = agentClient(c);
const topic = c.HCS_LEDGER_TOPIC_ID ? new HederaTopicWriter(client, c.HCS_LEDGER_TOPIC_ID) : undefined;
const jobs = agentJobs(c, client, db, topic);

const safe = (name: string, fn: () => Promise<unknown>) => () => fn().catch((e) => console.error(`${name} failed: ${(e as Error).message}`));

const app = buildApp({ c, db, topic, books: jobs.books, feed: jobs.feed, health: jobs.health, lastTreasury: jobs.lastTreasury,
  paidChat: c.INFERENCE_URL && c.HEDERA_NETWORK === "mainnet" ? rhizoChat(c, { db, topic, books: jobs.books }) : undefined });

// Optional testnet copy under /testnet (own account, topic and database; no buying, no treasury).
const tEnv = testnetEnv(process.env);
let testnetFetch: ((r: Request) => Response | Promise<Response>) | null = null;
if (tEnv) {
  const tc = loadConfig(tEnv);
  const tdb = openDb(tc.DB_PATH);
  const tclient = agentClient(tc);
  const ttopic = new HederaTopicWriter(tclient, tc.HCS_LEDGER_TOPIC_ID!);
  const tjobs = agentJobs(tc, tclient, tdb, ttopic);
  testnetFetch = buildApp({ c: tc, db: tdb, topic: ttopic, books: tjobs.books, feed: tjobs.feed, health: tjobs.health, lastTreasury: tjobs.lastTreasury }).fetch;
  void safe("testnet scan", tjobs.scan)();
  setInterval(safe("testnet scan", tjobs.scan), tc.SCAN_EVERY_MIN * 60_000);
  setInterval(safe("testnet health", tjobs.healthTick), 30 * 60_000);
  console.log(`testnet copy as ${tc.HEDERA_ACCOUNT_ID} at ${tc.PUBLIC_URL}`);
}
const route = (req: Request) => {
  const t = testnetFetch ? stripPrefix(req) : null;
  return t ? testnetFetch!(t) : app.fetch(req);
};
serve({ fetch: route, port: c.PORT }, () => console.log(`scoutbook on ${c.HEDERA_NETWORK} as ${c.HEDERA_ACCOUNT_ID} on :${c.PORT}`));

await safe("scan", jobs.scan)();
await safe("health", jobs.healthTick)();
setInterval(safe("scan", jobs.scan), c.SCAN_EVERY_MIN * 60_000);
setInterval(safe("health", jobs.healthTick), 10 * 60_000);
setInterval(safe("treasury", jobs.treasuryTick), c.TREASURY_EVERY_MIN * 60_000);
