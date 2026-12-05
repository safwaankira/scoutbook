import Database from "better-sqlite3";

export type Kind = "earn" | "spend" | "swap" | "decision" | "health";
export type Token = "HBAR" | "USDC" | "none";

export interface LedgerEvent {
  id: string;
  ts: string;
  kind: Kind;
  amountTinybar: string; // integer string; for USDC rows this is micro-USDC
  token: Token;
  counterparty: string | null;
  txId: string | null;
  memo: string;
  hcsSeq: number | null;
}

export type DB = Database.Database;

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, ts TEXT NOT NULL, kind TEXT NOT NULL,
      amount_tinybar TEXT NOT NULL, token TEXT NOT NULL,
      counterparty TEXT, tx_id TEXT, memo TEXT NOT NULL, hcs_seq INTEGER
    );
    CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  `);
  return db;
}

export function insertEvent(db: DB, e: LedgerEvent): void {
  db.prepare(
    `INSERT INTO events (id, ts, kind, amount_tinybar, token, counterparty, tx_id, memo, hcs_seq)
     VALUES (@id, @ts, @kind, @amountTinybar, @token, @counterparty, @txId, @memo, @hcsSeq)`,
  ).run(e);
}

export function setHcsSeq(db: DB, id: string, seq: number): void {
  db.prepare(`UPDATE events SET hcs_seq = ? WHERE id = ?`).run(seq, id);
}

type Row = {
  id: string; ts: string; kind: Kind; amount_tinybar: string; token: Token;
  counterparty: string | null; tx_id: string | null; memo: string; hcs_seq: number | null;
};

const fromRow = (r: Row): LedgerEvent => ({
  id: r.id, ts: r.ts, kind: r.kind, amountTinybar: r.amount_tinybar, token: r.token,
  counterparty: r.counterparty, txId: r.tx_id, memo: r.memo, hcsSeq: r.hcs_seq,
});

export function listEvents(db: DB, limit = 50): LedgerEvent[] {
  return (db.prepare(`SELECT * FROM events ORDER BY ts DESC, rowid DESC LIMIT ?`).all(limit) as Row[]).map(fromRow);
}

/** Sum of HBAR earn and spend rows since `sinceIso`, as integer tinybar strings. */
export function totals(db: DB, sinceIso: string): { earnedTinybar: string; spentTinybar: string; earnCount: number } {
  const rows = db
    .prepare(`SELECT kind, amount_tinybar FROM events WHERE ts >= ? AND token = 'HBAR' AND kind IN ('earn','spend')`)
    .all(sinceIso) as { kind: Kind; amount_tinybar: string }[];
  let earned = 0n, spent = 0n, earnCount = 0;
  for (const r of rows) {
    if (r.kind === "earn") { earned += BigInt(r.amount_tinybar); earnCount++; }
    else spent += BigInt(r.amount_tinybar);
  }
  return { earnedTinybar: earned.toString(), spentTinybar: spent.toString(), earnCount };
}

/** USDC spent since a time, in micro-USDC (6 decimals). */
export function usdcSpent(db: DB, sinceIso: string): bigint {
  const rows = db.prepare(`SELECT amount_tinybar FROM events WHERE ts >= ? AND token = 'USDC' AND kind = 'spend'`).all(sinceIso) as { amount_tinybar: string }[];
  return rows.reduce((a, r) => a + BigInt(r.amount_tinybar), 0n);
}

/** USDC earned from x402 sales since a time: total in micro-USDC and number of sales. */
export function usdcEarned(db: DB, sinceIso: string): { micro: bigint; count: number } {
  const rows = db.prepare(`SELECT amount_tinybar FROM events WHERE ts >= ? AND token = 'USDC' AND kind = 'earn'`).all(sinceIso) as { amount_tinybar: string }[];
  return { micro: rows.reduce((a, r) => a + BigInt(r.amount_tinybar), 0n), count: rows.length };
}

export function countKind(db: DB, kind: Kind, sinceIso: string, memoLike?: string): number {
  const row = memoLike
    ? db.prepare(`SELECT COUNT(*) n FROM events WHERE kind = ? AND ts >= ? AND memo LIKE ?`).get(kind, sinceIso, memoLike)
    : db.prepare(`SELECT COUNT(*) n FROM events WHERE kind = ? AND ts >= ?`).get(kind, sinceIso);
  return (row as { n: number }).n;
}

export function kvGet(db: DB, k: string): string | undefined {
  return (db.prepare(`SELECT v FROM kv WHERE k = ?`).get(k) as { v: string } | undefined)?.v;
}
export function kvSet(db: DB, k: string, v: string): void {
  db.prepare(`INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, v);
}
