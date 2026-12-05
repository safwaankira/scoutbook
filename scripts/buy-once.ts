// Buys one input from the sellers in SELLERS (falls through the list if one fails). Policy-gated.
import { config } from "../src/config.js";
import { agentClient, HederaTopicWriter } from "../src/hedera.js";
import { openDb } from "../src/ledger/index.js";
import { liveBooks } from "../src/state.js";
import { buyInput, parseSellers } from "../src/buyer/index.js";

const c = config();
const client = agentClient(c);
const db = openDb(c.DB_PATH);
const topic = c.HCS_LEDGER_TOPIC_ID ? new HederaTopicWriter(client, c.HCS_LEDGER_TOPIC_ID) : undefined;
const sellers = parseSellers(c.SELLERS);
if (!sellers.length) { console.log('set SELLERS="name|GET|https://seller/endpoint|0.05" in .env'); process.exit(1); }
const r = await buyInput(c, sellers, { db, topic, books: () => liveBooks(c, client, db) });
console.log(JSON.stringify(r, null, 2).slice(0, 2000));
process.exit(r.ok ? 0 : 1);
