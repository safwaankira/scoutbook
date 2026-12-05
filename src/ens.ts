// Live ENSv2 lookups (Sepolia): how other agents find Scoutbook, done the same way at runtime.
// Everything goes through the ENSv2 Universal Resolver; nothing here is hard-coded except the name.
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import type { Config } from "./config.js";

export const ENSV2_UNIVERSAL_RESOLVER = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as const;
export const SKILLS = ["feed", "verdict", "treasury"] as const;

export type EnsEntry = { name: string; address: string | null; web: string | null; a2a: string | null; context: string | null };
export type EnsProfile = { at: string; resolver: string; network: "sepolia"; entries: EnsEntry[] };

export function ensClient(c: Pick<Config, "SEPOLIA_RPC_URL">) {
  return createPublicClient({ chain: sepolia, transport: http(c.SEPOLIA_RPC_URL, { timeout: 10_000 }) });
}

/** Resolves one name's agent records (ENSIP-26) through the Universal Resolver. */
export async function resolveAgent(c: Pick<Config, "SEPOLIA_RPC_URL">, name: string): Promise<EnsEntry> {
  const pub = ensClient(c);
  const n = normalize(name);
  const text = (key: string) => pub.getEnsText({ name: n, key, universalResolverAddress: ENSV2_UNIVERSAL_RESOLVER }).catch(() => null);
  const [address, web, a2a, context] = await Promise.all([
    pub.getEnsAddress({ name: n, universalResolverAddress: ENSV2_UNIVERSAL_RESOLVER }).catch(() => null),
    text("agent-endpoint[web]"), text("agent-endpoint[a2a]"), text("agent-context"),
  ]);
  return { name: n, address: address ?? null, web: web ?? null, a2a: a2a ?? null, context: context ?? null };
}

let cache: EnsProfile | null = null;
/** The name and one subname per skill, resolved live (cached 10 minutes). */
export async function ensProfile(c: Config): Promise<EnsProfile> {
  if (cache && Date.now() - Date.parse(cache.at) < 600_000) return cache;
  const names = [c.ENS_NAME, ...SKILLS.map((s) => `${s}.${c.ENS_NAME}`)];
  const entries = await Promise.all(names.map((n) => resolveAgent(c, n)));
  cache = { at: new Date().toISOString(), resolver: ENSV2_UNIVERSAL_RESOLVER, network: "sepolia", entries };
  return cache;
}

/** Health: the verdict subname must point at this server's paid verdict route. */
export async function ensMatchesServer(c: Config): Promise<string> {
  const v = await resolveAgent(c, `verdict.${c.ENS_NAME}`);
  const want = `${c.PUBLIC_URL.replace(/\/$/, "")}/api/verdict`;
  if (v.web !== want) throw new Error(`verdict.${c.ENS_NAME} points to ${v.web ?? "nothing"}, expected ${want}`);
  return `verdict.${c.ENS_NAME} resolves to this server`;
}
