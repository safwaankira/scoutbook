// Free contest sources. Each returns normalized items; failures are reported, never thrown.

export interface Contest {
  id: string;
  source: "devpost" | "github";
  title: string;
  url: string;
  prizeUsd: number | null;
  deadline: string | null; // ISO date
  participants: number | null;
  tags: string[];
  summary: string;
}

export type SourceResult = { items: Contest[]; error?: string };

const CRYPTO = /\b(blockchain|web3|crypto|cryptocurrency|ethereum|eth|evm|solana|bitcoin|btc|defi|nft|dao|onchain|on-chain|smart contracts?|hedera|polygon|starknet|sui|aptos|near protocol|avalanche|arbitrum|optimism|zk|zero[- ]knowledge|layer ?2|l2|stablecoins?|wallets?|x402|ens|celo|monad|cosmos|polkadot|cardano|tezos|algorand|stellar)\b/i;

/** Scoutbook only ranks crypto contests: theme, title or summary must name a chain or crypto topic. */
export const isCrypto = (c: Contest) => CRYPTO.test([c.title, c.tags.join(" "), c.summary].join(" "));

const money = (s: string): number | null => {
  const m = s.replace(/<[^>]+>/g, "").match(/\$\s?([\d,]+(?:\.\d+)?)\s*(k|K)?/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return m[2] ? n * 1000 : n;
};

export async function devpost(f: typeof fetch = fetch): Promise<SourceResult> {
  try {
    const r = await f("https://devpost.com/api/hackathons?status[]=open&order_by=deadline&per_page=40", {
      headers: { "user-agent": "scoutbook/0.1 (+https://github.com/safwaankira/scoutbook)" },
    });
    if (!r.ok) return { items: [], error: `devpost ${r.status}` };
    const j = (await r.json()) as {
      hackathons: { id: number; title: string; url: string; prize_amount: string; submission_period_dates: string; registrations_count: number; themes: { name: string }[]; open_state: string; time_left_to_submission: string }[];
    };
    return {
      items: j.hackathons.map((h) => ({
        id: `devpost:${h.id}`,
        source: "devpost" as const,
        title: h.title,
        url: h.url,
        prizeUsd: money(h.prize_amount ?? ""),
        deadline: parseDevpostEnd(h.submission_period_dates),
        participants: h.registrations_count ?? null,
        tags: (h.themes ?? []).map((t) => t.name),
        summary: `${h.time_left_to_submission ?? ""} · ${h.submission_period_dates ?? ""}`.trim(),
      })),
    };
  } catch (e) {
    return { items: [], error: `devpost ${(e as Error).message}` };
  }
}

/** "Nov 20 - Dec 31, 2026" → "2026-12-31" */
export function parseDevpostEnd(s: string | undefined): string | null {
  if (!s) return null;
  const end = s.split("-").pop()!.trim();
  const year = s.match(/(\d{4})\s*$/)?.[1];
  const withYear = /\d{4}/.test(end) ? end : `${end}, ${year}`;
  const d = new Date(`${withYear} UTC`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export async function githubBounties(token?: string, f: typeof fetch = fetch): Promise<SourceResult> {
  try {
    // crypto bounties only: GitHub's search ORs the chain terms, isCrypto() re-checks each result
    const q = encodeURIComponent('label:bounty state:open is:issue (web3 OR blockchain OR solana OR ethereum OR hedera)');
    const r = await f(`https://api.github.com/search/issues?q=${q}&sort=created&order=desc&per_page=100`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "scoutbook/0.1", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    if (!r.ok) return { items: [], error: `github ${r.status}` };
    const j = (await r.json()) as { items: { id: number; title: string; html_url: string; body: string | null; comments: number; labels: { name: string }[] }[] };
    return {
      items: j.items.map((i) => ({
        id: `github:${i.id}`,
        source: "github" as const,
        title: i.title,
        url: i.html_url,
        prizeUsd: money(`${i.title} ${(i.body ?? "").slice(0, 2000)}`),
        deadline: null,
        participants: i.comments,
        tags: i.labels.map((l) => l.name),
        summary: (i.body ?? "").replace(/\s+/g, " ").slice(0, 280),
      })),
    };
  } catch (e) {
    return { items: [], error: `github ${(e as Error).message}` };
  }
}
