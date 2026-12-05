import { serve } from "@hono/node-server";
import { config } from "./config.js";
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
serve({ fetch: app.fetch, port: c.PORT }, () => console.log(`scoutbook on ${c.HEDERA_NETWORK} as ${c.HEDERA_ACCOUNT_ID} on :${c.PORT}`));

await safe("scan", jobs.scan)();
await safe("health", jobs.healthTick)();
setInterval(safe("scan", jobs.scan), c.SCAN_EVERY_MIN * 60_000);
setInterval(safe("health", jobs.healthTick), 10 * 60_000);
setInterval(safe("treasury", jobs.treasuryTick), c.TREASURY_EVERY_MIN * 60_000);
