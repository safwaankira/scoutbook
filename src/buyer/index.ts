// Buyer: pays other agents' x402 endpoints on Hedera for inputs. Every payment is approved by
// the books first; if a seller fails, the next one in the list is hired instead.
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey as HieroKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { caip2, USDC, type Config } from "../config.js";
import { approveSpend, approveUsdcSpend, type BooksState } from "../policy/books.js";
import { record, usdcSpent, type DB, type TopicWriter } from "../ledger/index.js";

export interface Seller { name: string; url: string; method: "GET" | "POST"; body?: unknown; maxHbar: number; asset?: "HBAR" | "USDC" }

/** SELLERS env: "name|METHOD|url|max[|HBAR|USDC];…" — max is in the seller's asset (HBAR by default). */
export function parseSellers(s: string): Seller[] {
  return s.split(";").map((x) => x.trim()).filter(Boolean).map((x) => {
    const [name, method, url, max, asset] = x.split("|");
    return { name, method: method === "POST" ? "POST" : "GET", url, maxHbar: Number(max) || 0.05, asset: asset === "USDC" ? "USDC" : "HBAR" };
  });
}

export type BuyResult = { ok: true; seller: string; data: unknown; txId: string | null; paidHbar: number; paid: number; asset: "HBAR" | "USDC" } | { ok: false; tried: { seller: string; reason: string }[] };

export async function buyInput(
  c: Config,
  sellers: Seller[],
  deps: { db: DB; topic?: TopicWriter; books: () => Promise<BooksState>; f?: typeof fetch },
): Promise<BuyResult> {
  const tried: { seller: string; reason: string }[] = [];
  const signer = createClientHederaSigner(c.HEDERA_ACCOUNT_ID!, HieroKey.fromStringECDSA(c.HEDERA_PRIVATE_KEY.replace(/^0x/, "")), { network: caip2(c) });
  for (const s of sellers) {
    const isUsdc = s.asset === "USDC";
    const books = await deps.books();
    const since = new Date(); since.setUTCHours(0, 0, 0, 0);
    const d = isUsdc
      ? approveUsdcSpend(books, { amountUsdc: s.maxHbar, spentTodayUsdc: Number(usdcSpent(deps.db, since.toISOString())) / 1e6 })
      : approveSpend(books, { amountHbar: s.maxHbar, purpose: "input", payee: s.url });
    if (!d.ok) {
      tried.push({ seller: s.name, reason: `books said no: ${d.reason}` });
      await record({ kind: "decision", memo: `rejected buy from ${s.name}: ${d.reason}` }, deps);
      break; // a books rejection applies to every seller
    }
    const unit = isUsdc ? 1e6 : 1e8;
    const assetId = isUsdc ? USDC[c.HEDERA_NETWORK] : "0.0.0";
    const cap = String(Math.round(s.maxHbar * unit));
    let offered: string | null = null; // the seller's asked amount we agreed to pay
    const client = x402Client.fromConfig({
      schemes: [{ network: "hedera:*", client: new ExactHederaScheme(signer) }],
      // never pay more than the per-seller cap, whatever the seller asks; only the seller's configured asset
      policies: [(_v, reqs) => { const ok = reqs.filter((r) => r.network === caip2(c) && r.asset === assetId && BigInt(r.amount) <= BigInt(cap)); offered = ok[0]?.amount ?? null; return ok; }],
      spendControls: { maxAmountPerPayment: false, allowedAssets: [{ network: caip2(c), asset: assetId, maxAmountPerPayment: cap }] },
    });
    const pay = wrapFetchWithPayment(deps.f ?? fetch, client);
    try {
      const res = await pay(s.url, { method: s.method, headers: { "content-type": "application/json" }, body: s.method === "POST" ? JSON.stringify(s.body ?? {}) : undefined, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) { tried.push({ seller: s.name, reason: `status ${res.status}` }); continue; }
      const settle = new x402HTTPClient(client).getPaymentSettleResponse((n) => res.headers.get(n));
      const data = await res.json().catch(() => null);
      const amount = (settle as { amount?: string } | null)?.amount ?? offered;
      const paid = amount ? Number(amount) / unit : s.maxHbar;
      // amountTinybar holds the smallest unit of `token`: tinybar for HBAR, micro-USDC for USDC
      await record({ kind: "spend", memo: `bought input from ${s.name}`, amountTinybar: String(Math.round(paid * unit)), token: isUsdc ? "USDC" : "HBAR", counterparty: s.url, txId: settle?.transaction ?? null }, deps);
      return { ok: true, seller: s.name, data, txId: settle?.transaction ?? null, paidHbar: isUsdc ? 0 : paid, paid, asset: isUsdc ? "USDC" : "HBAR" };
    } catch (e) {
      tried.push({ seller: s.name, reason: (e as Error).message.slice(0, 120) });
      await record({ kind: "decision", memo: `seller ${s.name} failed, hiring next: ${(e as Error).message.slice(0, 80)}` }, deps);
    }
  }
  return { ok: false, tried };
}
