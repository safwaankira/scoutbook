import { describe, expect, it } from "vitest";
import { rank } from "../src/scanner/rank.js";
import { parseDevpostEnd, type Contest } from "../src/scanner/sources.js";
import { decide } from "../src/scanner/verdict.js";

const c = (o: Partial<Contest>): Contest => ({ id: "x", source: "devpost", title: "t", url: `u${Math.random()}`, prizeUsd: 1000, deadline: null, participants: null, tags: [], summary: "", ...o });

describe("rank", () => {
  const now = new Date("2026-12-05T00:00:00Z");
  it("drops closed contests", () => expect(rank([c({ deadline: "2026-12-01" })], now)).toHaveLength(0));
  it("prefers a soon, uncrowded, rich contest", () => {
    const r = rank([c({ title: "crowded", participants: 5000, deadline: "2027-02-01" }), c({ title: "good", participants: 20, deadline: "2026-12-12", prizeUsd: 5000 })], now);
    expect(r[0].title).toBe("good");
    expect(r[0].why.join(" ")).toMatch(/per entrant|small field/);
  });
  it("dedupes by url", () => expect(rank([c({ url: "a" }), c({ url: "a" })], now)).toHaveLength(1));
});

describe("parseDevpostEnd", () => {
  it("handles a shared year", () => expect(parseDevpostEnd("Nov 20 - Dec 31, 2026")).toBe("2026-12-31"));
  it("handles a year on each side", () => expect(parseDevpostEnd("Dec 01, 2026 - Jan 15, 2027")).toBe("2027-01-15"));
  it("returns null for junk", () => expect(parseDevpostEnd("soon")).toBeNull());
});

describe("verdict.decide", () => {
  const text = "Submissions are open until Dec 20. Prize pool: $5,000. Open to everyone worldwide. Judged by the core team on originality.";
  it("ENTER with four grounded passes", () => {
    const raw = { checks: [
      { rule: "open", pass: true, evidence: "Submissions are open until Dec 20" },
      { rule: "real_prize", pass: true, evidence: "Prize pool: $5,000" },
      { rule: "eligible", pass: true, evidence: "Open to everyone worldwide" },
      { rule: "fair_judging", pass: true, evidence: "Judged by the core team" },
    ] };
    expect(decide(raw, text).call).toBe("ENTER");
  });
  it("discards evidence not found in the text", () => {
    const raw = { checks: [{ rule: "eligible", pass: false, evidence: "US residents only" }] };
    const d = decide(raw, text);
    expect(d.call).not.toBe("SKIP");
    expect(d.checks.find((x) => x.rule === "eligible")!.pass).toBeNull();
  });
  it("SKIP on a grounded hard fail", () => {
    const t = "Open to US residents only. Prize $500.";
    expect(decide({ checks: [{ rule: "eligible", pass: false, evidence: "Open to US residents only" }] }, t).call).toBe("SKIP");
  });
  it("MAYBE with no model", () => expect(decide({}, text).call).toBe("MAYBE"));
});

import { verdict as runVerdict } from "../src/scanner/verdict.js";
describe("paid inference routing", () => {
  const text = "Submissions open until Dec 20. Prize pool $5,000 for the winner. Open to individuals worldwide. Judged by named judges.";
  it("uses the paid seller when it answers", async () => {
    const v = await runVerdict(text, { model: "m", paidChat: async () => ({ content: '{"checks":[{"rule":"open","pass":true,"evidence":"Submissions open until Dec 20"}]}', model: "x via Rhizo", paid: 0.11, asset: "HBAR", txId: "0.0.1@1.2" }) });
    expect(v.inference?.via).toBe("rhizo-x402");
    expect(v.inference?.txId).toBe("0.0.1@1.2");
  });
  it("routes around a failed seller to the direct API", async () => {
    const f = (async () => new Response(JSON.stringify({ model: "deepseek", choices: [{ message: { content: '{"checks":[]}' } }] }))) as unknown as typeof fetch;
    const v = await runVerdict(text, { model: "m", apiKey: "k", f, paidChat: async () => ({ failed: "books said no: daily cap" }) });
    expect(v.inference?.via).toBe("deepseek-direct");
    expect(v.inference?.note).toContain("daily cap");
  });
});

import { decide as decideV } from "../src/scanner/verdict.js";
import { isCrypto } from "../src/scanner/sources.js";
describe("grounding and scope", () => {
  it("a pass with no quote counts as unknown", () => {
    const v = decideV({ checks: [{ rule: "open", pass: true, evidence: "" }, { rule: "eligible", pass: false, evidence: "" }] }, "some contest text that says nothing");
    expect(v.checks.find((c) => c.rule === "open")?.pass).toBeNull();
    expect(v.call).toBe("MAYBE");
  });
  it("keeps crypto contests and drops the rest", () => {
    const base = { id: "x", source: "devpost" as const, url: "u", prizeUsd: 1, deadline: null, participants: 1, summary: "" };
    expect(isCrypto({ ...base, title: "Agentic Markets", tags: ["Blockchain"] })).toBe(true);
    expect(isCrypto({ ...base, title: "Women's Health Research", tags: ["Health"] })).toBe(false);
    expect(isCrypto({ ...base, title: "AWS MSP AI Hackathon", tags: ["Machine Learning/AI"] })).toBe(false);
  });
});
