// Buys chat inference per call from Rhizo (another agent on Hedera) over x402, paid from the agent's account.
// The model is still DeepSeek; Rhizo resells it per request. Every buy goes through the books (see buyer/index.ts).
import type { Config } from "../config.js";
import type { BooksState } from "../policy/books.js";
import type { DB, TopicWriter } from "../ledger/index.js";
import type { PaidChat } from "../scanner/verdict.js";
import { buyInput } from "./index.js";

export const RHIZO_URL = "https://api.rhizo.reza.dev/v1/chat/completions";
/** Most HBAR one inference call may cost; Rhizo quotes ~0.115 HBAR for 1,200 tokens of DeepSeek. */
export const MAX_INFERENCE_HBAR = 0.25;

export function rhizoChat(c: Config, deps: { db: DB; topic?: TopicWriter; books: () => Promise<BooksState> }): PaidChat {
  return async (messages) => {
    const r = await buyInput(c, [{
      name: "rhizo-inference", method: "POST", url: c.INFERENCE_URL, maxHbar: MAX_INFERENCE_HBAR,
      body: { model: c.INFERENCE_MODEL, max_tokens: 1200, temperature: 0, messages },
    }], deps);
    if (!r.ok) return { failed: r.tried.map((t) => `${t.seller}: ${t.reason}`).join("; ") || "no seller" };
    const j = r.data as { model?: string; choices?: { message?: { content?: string } }[] };
    const content = j?.choices?.[0]?.message?.content;
    if (!content) return { failed: "paid but empty reply" };
    return { content, model: `${j.model ?? c.INFERENCE_MODEL} via Rhizo`, paid: r.paid, asset: r.asset, txId: r.txId };
  };
}
