// The HCS topic is the source of truth. Any process (the server on Fly, a script on a laptop) pulls the
// topic into its local SQLite before deciding, so caps and counts cover everything the agent did.
import { mirrorBase } from "../config.js";
import type { DB, Kind, Token } from "./db.js";

type Msg = { id?: string; ts?: string; kind?: Kind; amt?: string; tok?: Token; cp?: string | null; tx?: string | null; memo?: string };

/** Inserts topic messages that the local DB doesn't have yet. Returns how many were added. */
export async function syncFromTopic(db: DB, net: "testnet" | "mainnet", topicId: string, f: typeof fetch = fetch): Promise<number> {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO events (id, ts, kind, amount_tinybar, token, counterparty, tx_id, memo, hcs_seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const fix = db.prepare(`UPDATE events SET hcs_seq = ? WHERE id = ? AND hcs_seq IS NULL`);
  let url: string | null = `${mirrorBase(net)}/api/v1/topics/${topicId}/messages?limit=100&order=asc`;
  let added = 0;
  for (let page = 0; url && page < 20; page++) {
    const r = await f(url, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`mirror ${r.status}`);
    const j = (await r.json()) as { messages: { message: string; sequence_number: number }[]; links: { next: string | null } };
    for (const m of j.messages) {
      let e: Msg;
      try { e = JSON.parse(Buffer.from(m.message, "base64").toString("utf8")); } catch { continue; }
      if (!e.id || !e.ts || !e.kind) continue;
      const res = insert.run(e.id, e.ts, e.kind, e.amt ?? "0", e.tok ?? "none", e.cp ?? null, e.tx ?? null, e.memo ?? "", m.sequence_number);
      if (res.changes) added++; else fix.run(m.sequence_number, e.id);
    }
    url = j.links.next ? `${mirrorBase(net)}${j.links.next}` : null;
  }
  return added;
}
