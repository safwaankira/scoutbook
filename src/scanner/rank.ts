import type { Contest } from "./sources.js";

export interface Ranked extends Contest {
  score: number;
  why: string[];
}

const DAY = 86_400_000;

/** Plain-code ranking: prize, time left, crowd. The model never sets the score. */
export function rank(items: Contest[], now = new Date()): Ranked[] {
  const seen = new Set<string>();
  const out: Ranked[] = [];
  for (const c of items) {
    if (seen.has(c.url)) continue;
    seen.add(c.url);
    const why: string[] = [];
    let score = 0;
    if (c.prizeUsd) {
      score += Math.min(40, Math.log10(c.prizeUsd + 1) * 10);
      why.push(`prize $${Math.round(c.prizeUsd).toLocaleString("en-US")}`);
    } else why.push("prize unclear");
    if (c.deadline) {
      const days = (Date.parse(c.deadline) - now.getTime()) / DAY;
      if (days < 0) continue; // closed
      if (days < 1) { score += 5; why.push("closes within a day"); }
      else if (days <= 14) { score += 25; why.push(`${Math.ceil(days)}d left`); }
      else { score += 15; why.push(`${Math.ceil(days)}d left`); }
    } else score += 10;
    if (c.participants !== null) {
      const perK = c.prizeUsd ? c.prizeUsd / Math.max(c.participants, 1) : 0;
      if (perK >= 20) { score += 20; why.push(`$${Math.round(perK)} per entrant`); }
      else if (c.participants < 50) { score += 15; why.push("small field"); }
      else if (c.participants > 2000) { score -= 10; why.push("crowded"); }
    }
    out.push({ ...c, score: Math.round(score), why });
  }
  return out.sort((a, b) => b.score - a.score);
}
