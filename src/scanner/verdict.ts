// Enter-or-skip on one contest. The model reads the page and quotes evidence; code makes the call.
import { assertPublicUrl, safeGetText, type Resolver } from "./safe-fetch.js";

export type Check = { rule: Rule; pass: boolean | null; evidence: string };
export type Rule = "open" | "real_prize" | "eligible" | "fair_judging" | "not_crowded" | "worth_hours";
export const RULES: Rule[] = ["open", "real_prize", "eligible", "fair_judging", "not_crowded", "worth_hours"];

export interface Verdict {
  call: "ENTER" | "MAYBE" | "SKIP";
  checks: Check[];
  model: string | null;
  /** Who served the inference: bought per call from another agent over x402, or the DeepSeek API directly. */
  inference?: { via: "rhizo-x402" | "deepseek-direct" | "none"; paid?: number; asset?: string; txId?: string | null; note?: string };
}

export type ChatMessage = { role: "system" | "user"; content: string };
/** A paid chat call bought from another agent. Returns null when it could not be bought (books said no, seller down). */
export type PaidChat = (messages: ChatMessage[]) => Promise<{ content: string; model: string; paid: number; asset: string; txId: string | null } | { failed: string }>;

const SYSTEM = `You judge whether an individual builder (working solo, from any country) should enter a contest or bounty.
Return JSON only: {"checks":[{"rule":"open|real_prize|eligible|fair_judging|not_crowded|worth_hours","pass":true|false|null,"evidence":"<exact short quote from the text, or empty>"}]}
One check per rule, all six rules. pass=null when the text does not say. Evidence must be copied from the text, max 160 chars.
Rules: open = still accepting entries; real_prize = a concrete prize amount or reward is stated; eligible = open to individuals worldwide (no US-only/KYC-blocked/team-only); fair_judging = criteria or judges named; not_crowded = small field or many prizes; worth_hours = reward is plausible for under 3 days of work.`;

/** Code decides: any explicit fail on open/eligible/real_prize → SKIP; ≥4 passes → ENTER; else MAYBE. A pass or fail needs a quote found in the text; anything else becomes unknown. */
export function decide(raw: unknown, text: string): Omit<Verdict, "model"> {
  const lower = text.toLowerCase();
  const got = new Map<Rule, Check>();
  const arr = (raw as { checks?: unknown[] })?.checks ?? [];
  for (const c of arr as Partial<Check>[]) {
    if (!c || !RULES.includes(c.rule as Rule)) continue;
    let evidence = String(c.evidence ?? "").slice(0, 160);
    let pass = typeof c.pass === "boolean" ? c.pass : null;
    if (!evidence || !lower.includes(evidence.toLowerCase().slice(0, 40))) { evidence = ""; pass = null; } // no quote, or a quote not in the page: no call
    got.set(c.rule as Rule, { rule: c.rule as Rule, pass, evidence });
  }
  const checks = RULES.map((r) => got.get(r) ?? { rule: r, pass: null, evidence: "" });
  const failed = (r: Rule) => checks.find((c) => c.rule === r)?.pass === false;
  const passes = checks.filter((c) => c.pass === true).length;
  const call = failed("open") || failed("eligible") || failed("real_prize") ? "SKIP" : passes >= 4 ? "ENTER" : "MAYBE";
  return { call, checks };
}

const strip = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 12_000);

/** Reads a contest page as text. Sites that block datacenter IPs are read through the r.jina.ai reader instead.
 *  The URL comes from callers, so it only reaches public http(s) hosts, with a timeout and a 2 MB cap (see safe-fetch.ts). */
export async function readPage(url: string, f: typeof fetch = fetch, resolve?: Resolver): Promise<string> {
  await assertPublicUrl(url, resolve); // bad targets fail loudly instead of falling through to "paste the rules"
  const direct = await safeGetText(url, { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", accept: "text/html,*/*" }, f, resolve }).catch(() => null);
  if (direct?.ok) return strip(direct.text);
  const viaReader = await safeGetText(`https://r.jina.ai/${url}`, { headers: { accept: "text/plain" }, timeoutMs: 30_000, f, resolve }).catch(() => null);
  if (viaReader?.ok) return viaReader.text.replace(/\s+/g, " ").trim().slice(0, 12_000);
  throw new Error(`that page returned ${direct?.status || "no answer"}; paste the rules text instead`);
}

export async function verdict(text: string, opts: { apiKey?: string; model: string; f?: typeof fetch; paidChat?: PaidChat }): Promise<Verdict> {
  const f = opts.f ?? fetch;
  const messages: ChatMessage[] = [{ role: "system", content: SYSTEM }, { role: "user", content: `<contest>\n${text.slice(0, 12_000)}\n</contest>` }];
  let note: string | undefined;
  if (opts.paidChat) {
    // Inference is the agent's main input: buy it per call; if that fails, route around to the direct API.
    const r = await opts.paidChat(messages).catch((e) => ({ failed: (e as Error).message }));
    if ("content" in r) {
      let raw: unknown = {};
      try { raw = JSON.parse(r.content.replace(/^```(json)?|```$/g, "").trim()); } catch { /* keep empty */ }
      return { ...decide(raw, text), model: r.model, inference: { via: "rhizo-x402", paid: r.paid, asset: r.asset, txId: r.txId } };
    }
    note = `paid inference unavailable (${r.failed.slice(0, 80)}); used DeepSeek directly`;
  }
  if (!opts.apiKey) return { ...decide({ checks: [] }, text), model: null, inference: { via: "none", note } };
  const r = await f("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages,
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!r.ok) throw new Error(`model ${r.status}`);
  const j = (await r.json()) as { choices: { message: { content: string } }[]; model: string };
  let raw: unknown = {};
  try { raw = JSON.parse(j.choices[0]?.message?.content ?? "{}"); } catch { /* keep empty */ }
  return { ...decide(raw, text), model: j.model ?? opts.model, inference: { via: "deepseek-direct", note } };
}
