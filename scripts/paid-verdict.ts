// One verdict with inference bought from Rhizo over x402 (mainnet). Usage: npm run verdict:paid -- <url>
import { config } from "../src/config.js";
import { agentClient, HederaTopicWriter } from "../src/hedera.js";
import { openDb } from "../src/ledger/index.js";
import { liveBooks } from "../src/state.js";
import { readPage, verdict } from "../src/scanner/verdict.js";
import { rhizoChat } from "../src/buyer/inference.js";

const c = config();
const client = agentClient(c);
const db = openDb(c.DB_PATH);
const topic = c.HCS_LEDGER_TOPIC_ID ? new HederaTopicWriter(client, c.HCS_LEDGER_TOPIC_ID) : undefined;
const url = process.argv[2] ?? "https://aws-agentic-msp.devpost.com/";
const text = await readPage(url);
const v = await verdict(text, { apiKey: c.DEEPSEEK_API_KEY, model: c.DEEPSEEK_MODEL, paidChat: rhizoChat(c, { db, topic, books: () => liveBooks(c, client, db) }) });
console.log(JSON.stringify({ call: v.call, model: v.model, inference: v.inference, checks: v.checks.map((x) => `${x.rule}:${x.pass}`) }, null, 2));
process.exit(0);
