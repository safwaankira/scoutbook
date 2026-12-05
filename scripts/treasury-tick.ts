// Runs one treasury decision now: model proposes, the books approve or reject, approved swaps execute.
import { config } from "../src/config.js";
import { agentClient, HederaTopicWriter } from "../src/hedera.js";
import { openDb } from "../src/ledger/index.js";
import { agentJobs } from "../src/loop.js";

const c = config();
const client = agentClient(c);
const topic = c.HCS_LEDGER_TOPIC_ID ? new HederaTopicWriter(client, c.HCS_LEDGER_TOPIC_ID) : undefined;
const out = await agentJobs(c, client, openDb(c.DB_PATH), topic).treasuryTick();
console.log(JSON.stringify(out, null, 2));
process.exit(0);
