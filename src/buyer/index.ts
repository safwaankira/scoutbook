// Buyer: pays other agents' x402 endpoints on Hedera for inputs. Every payment is approved by
// the books first; if a seller fails, the next one in the list is hired instead.
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey as HieroKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { caip2, type Config } from "../config.js";
import { approveSpend, type BooksState } from "../policy/books.js";
import { record, type DB, type TopicWriter } from "../ledger/index.js";

export interface Seller { name: string; url: string; method: "GET" | "POST"; body?: unknown; maxHbar: number }

/** SELLERS env: "name|METHOD|url|maxHbar;name2|GET|url2|0.05" */
export function parseSellers(s: string): Seller[] {
  return s.split(";").map((x) => x.trim()).filter(Boolean).map((x) => {
    const [name, method, url, max] = x.split("|");
    return { name, method: method === "POST" ? "POST" : "GET", url, maxHbar: Number(max) || 0.05 };
  });
}

export type BuyResult = { ok: true; seller: string; data: unknown; txId: string | null; paidHbar: number } | { ok: false; tried: { seller: string; reason: string }[] };

export async function buyInput(
  c: Config,
  sellers: Seller[],
  deps: { db: DB; topic?: TopicWriter; books: () => Promise<BooksState>; f?: typeof fetch },
): Promise<BuyResult> {
  const tried: { seller: string; reason: string }[] = [];
  const signer = createClientHederaSigner(c.HEDERA_ACCOUNT_ID!, HieroKey.fromStringECDSA(c.HEDERA_PRIVATE_KEY.replace(/^0x/, "")), { network: caip2(c) });
  for (const s of sellers) {
    const d = approveSpend(await deps.books(), { amountHbar: s.maxHbar, purpose: "input", payee: s.url });
    if (!d.ok) {
      tried.push({ seller: s.name, reason: `books said no: ${d.reason}` });
      await record({ kind: "decision", memo: `rejected buy from ${s.name}: ${d.reason}` }, deps);
      break; // a books rejection applies to every seller
    }
    const cap = String(Math.round(s.maxHbar * 1e8));
    let offered: string | null = null; // the seller's asked amount we agreed to pay
    const client = x402Client.fromConfig({
      schemes: [{ network: "hedera:*", client: new ExactHederaScheme(signer) }],
      // never pay more than the per-seller cap, whatever the seller asks; HBAR only
      policies: [(_v, reqs) => { const ok = reqs.filter((r) => r.asset === "0.0.0" && BigInt(r.amount) <= BigInt(cap)); offered = ok[0]?.amount ?? null; return ok; }],
      spendControls: { maxAmountPerPayment: false, allowedAssets: [{ network: caip2(c), asset: "0.0.0", maxAmountPerPayment: cap }] },
    });
    const pay = wrapFetchWithPayment(deps.f ?? fetch, client);
    try {
      const res = await pay(s.url, { method: s.method, headers: { "content-type": "application/json" }, body: s.method === "POST" ? JSON.stringify(s.body ?? {}) : undefined, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) { tried.push({ seller: s.name, reason: `status ${res.status}` }); continue; }
      const settle = new x402HTTPClient(client).getPaymentSettleResponse((n) => res.headers.get(n));
      const data = await res.json().catch(() => null);
      const amount = (settle as { amount?: string } | null)?.amount ?? offered;
      const paidHbar = amount ? Number(amount) / 1e8 : s.maxHbar;
      await record({ kind: "spend", memo: `bought input from ${s.name}`, amountTinybar: String(Math.round(paidHbar * 1e8)), token: "HBAR", counterparty: s.url, txId: settle?.transaction ?? null }, deps);
      return { ok: true, seller: s.name, data, txId: settle?.transaction ?? null, paidHbar };
    } catch (e) {
      tried.push({ seller: s.name, reason: (e as Error).message.slice(0, 120) });
      await record({ kind: "decision", memo: `seller ${s.name} failed, hiring next: ${(e as Error).message.slice(0, 80)}` }, deps);
    }
  }
  return { ok: false, tried };
}
