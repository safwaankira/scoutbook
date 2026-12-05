import { randomUUID } from "node:crypto";
import { insertEvent, setHcsSeq, type DB, type Kind, type LedgerEvent, type Token } from "./db.js";

export interface TopicWriter {
  submit(json: string): Promise<{ sequence: number }>;
}

export const MAX_HCS_BYTES = 1000;

export function assertMessageSize(json: string): void {
  const n = Buffer.byteLength(json, "utf8");
  if (n > MAX_HCS_BYTES) throw new Error(`hcs message too large: ${n} bytes`);
}

export type NewEvent = {
  kind: Kind;
  memo: string;
  amountTinybar?: string;
  token?: Token;
  counterparty?: string | null;
  txId?: string | null;
};

/** Compact public form of an event, as written to the HCS ledger topic. */
export function toHcsJson(e: LedgerEvent): string {
  return JSON.stringify({ v: 1, id: e.id, ts: e.ts, kind: e.kind, amt: e.amountTinybar, tok: e.token, cp: e.counterparty, tx: e.txId, memo: e.memo });
}

/** Records an event locally, then publishes it to HCS. A failed HCS write keeps the local row (hcsSeq stays null). */
export async function record(ev: NewEvent, deps: { db: DB; topic?: TopicWriter; now?: () => Date }): Promise<LedgerEvent> {
  const e: LedgerEvent = {
    id: randomUUID(),
    ts: (deps.now?.() ?? new Date()).toISOString(),
    kind: ev.kind,
    amountTinybar: ev.amountTinybar ?? "0",
    token: ev.token ?? "none",
    counterparty: ev.counterparty ?? null,
    txId: ev.txId ?? null,
    memo: ev.memo.slice(0, 200),
    hcsSeq: null,
  };
  insertEvent(deps.db, e);
  if (deps.topic) {
    try {
      const json = toHcsJson(e);
      assertMessageSize(json);
      const { sequence } = await deps.topic.submit(json);
      setHcsSeq(deps.db, e.id, sequence);
      e.hcsSeq = sequence;
    } catch (err) {
      console.error(`hcs submit failed: ${(err as Error).message}`);
    }
  }
  return e;
}

export * from "./db.js";
export * from "./sync.js";
