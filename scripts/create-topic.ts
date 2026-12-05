// Creates the public HCS ledger topic (once) and writes a first "ledger online" event.
import { config, hashscan } from "../src/config.js";
import { agentClient, agentKey, createTopic, HederaTopicWriter } from "../src/hedera.js";
import { openDb, record } from "../src/ledger/index.js";
import { setEnv } from "./env.js";

const c = config();
const client = agentClient(c);
let id = c.HCS_LEDGER_TOPIC_ID;
if (!id) {
  id = await createTopic(client, "scoutbook ledger v1", agentKey(c));
  setEnv("HCS_LEDGER_TOPIC_ID", id);
  const e = await record({ kind: "health", memo: "ledger online" }, { db: openDb(c.DB_PATH), topic: new HederaTopicWriter(client, id) });
  console.log(`first ledger event seq ${e.hcsSeq}`);
}
console.log(`ledger topic ${id}\n${hashscan(c.HEDERA_NETWORK, "topic", id)}`);
process.exit(0);
