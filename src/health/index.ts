// Self-checks run on a timer. A check that flips state is written to the ledger, so outages are public.
import { facilitatorUrl, mirrorBase, type Config } from "../config.js";
import { record, type DB, type TopicWriter } from "../ledger/index.js";
import { ensMatchesServer } from "../ens.js";

export type CheckResult = { ok: boolean; detail: string; at: string };
export type Checks = Record<string, CheckResult>;

type Probe = () => Promise<string>; // resolves with a detail string, throws on failure

export function probes(c: Config, extra: { feedAt: () => string | null; f?: typeof fetch }): Record<string, Probe> {
  const f = extra.f ?? fetch;
  const get = async (url: string, init?: RequestInit) => {
    const r = await f(url, { ...init, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`${r.status}`);
    return r;
  };
  const p: Record<string, Probe> = {
    mirror: async () => { await get(`${mirrorBase(c.HEDERA_NETWORK)}/api/v1/network/exchangerate`); return "mirror node answers"; },
    facilitator: async () => {
      const h: Record<string, string> = c.FACILITATOR_API_KEY ? { "X-Api-Key": c.FACILITATOR_API_KEY } : {};
      const j = (await (await get(`${facilitatorUrl(c)}/supported`, { headers: h })).json()) as { kinds?: { network: string }[] };
      const nets = (j.kinds ?? []).map((k) => k.network);
      const want = c.HEDERA_NETWORK === "mainnet" ? "hedera:mainnet" : "hedera:testnet";
      if (!nets.includes(want)) throw new Error(`facilitator does not list ${want}`);
      return `settles on ${want}`;
    },
    feed: async () => {
      const at = extra.feedAt();
      if (!at) throw new Error("no scan yet");
      const ageMin = (Date.now() - Date.parse(at)) / 60_000;
      if (ageMin > c.SCAN_EVERY_MIN * 2 + 5) throw new Error(`feed is ${Math.round(ageMin)} min old`);
      return `feed ${Math.round(ageMin)} min old`;
    },
  };
  if (c.ENS_NAME && c.SEPOLIA_RPC_URL && c.PUBLIC_URL.startsWith("https://")) p.ens = () => ensMatchesServer(c);
  if (c.DEEPSEEK_API_KEY) {
    p.model = async () => { await get("https://api.deepseek.com/models", { headers: { authorization: `Bearer ${c.DEEPSEEK_API_KEY}` } }); return "model API answers"; };
  }
  return p;
}

export async function runChecks(prev: Checks, ps: Record<string, Probe>, deps: { db: DB; topic?: TopicWriter }): Promise<Checks> {
  const out: Checks = {};
  for (const [name, probe] of Object.entries(ps)) {
    const at = new Date().toISOString();
    try { out[name] = { ok: true, detail: await probe(), at }; }
    catch (e) { out[name] = { ok: false, detail: (e as Error).message.slice(0, 120), at }; }
    const before = prev[name];
    if (!before || before.ok !== out[name].ok) {
      await record({ kind: "health", memo: `${name} ${out[name].ok ? "ok" : "DOWN"}: ${out[name].detail}` }, deps);
    }
  }
  return out;
}
