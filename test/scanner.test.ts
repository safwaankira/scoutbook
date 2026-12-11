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

import { devpost, superteam, worthListing, MAX_PER_REPO } from "../src/scanner/sources.js";
describe("feed sources", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const h = (id: number) => ({ id, title: `Web3 hack ${id}`, url: `https://d/${id}`, prize_amount: "$1,000", submission_period_dates: "Nov 1 - Dec 31, 2026", registrations_count: 10, themes: [{ name: "Blockchain" }], open_state: "open", time_left_to_submission: "" });
  it("devpost pages until every open hackathon is read", async () => {
    const pages: Record<number, unknown[]> = { 1: [h(1), h(2)], 2: [h(3)], 3: [] };
    const f = (async (u: string) => json({ hackathons: pages[Number(new URL(u).searchParams.get("page"))] ?? [], meta: { total_count: 3 } })) as unknown as typeof fetch;
    const r = await devpost(f);
    expect(r.items.map((i) => i.id)).toEqual(["devpost:1", "devpost:2", "devpost:3"]);
  });
  it("superteam keeps open bounties and prices stablecoin rewards in USD", async () => {
    const f = (async () => json([
      { id: "a", slug: "build-x", title: "Build X", type: "bounty", rewardAmount: 500, token: "USDC", deadline: "2026-12-24T00:00:00Z", status: "OPEN", isWinnersAnnounced: false, _count: { Submission: 34 }, sponsor: { name: "S" } },
      { id: "b", slug: "old", title: "Old", type: "bounty", rewardAmount: 500, token: "USDC", deadline: null, status: "CLOSED", isWinnersAnnounced: true },
      { id: "c", slug: "sol", title: "Paid in SOL", type: "bounty", rewardAmount: 5, token: "SOL", deadline: null, status: "OPEN", isWinnersAnnounced: false },
    ])) as unknown as typeof fetch;
    const r = await superteam(f);
    expect(r.items.map((i) => i.url)).toEqual(["https://earn.superteam.fun/listing/build-x", "https://earn.superteam.fun/listing/sol"]);
    expect(r.items[0]).toMatchObject({ prizeUsd: 500, participants: 34, deadline: "2026-12-24" });
    expect(r.items[1].prizeUsd).toBeNull();
  });
  it("one repository can't fill the feed", () => {
    const gh = (n: number, repo = "farm/bounties") => ({ id: `g${n}`, source: "github" as const, title: `[Bounty] $100 solana fix ${n}`, url: `https://github.com/${repo}/issues/${n}`, prizeUsd: 100, deadline: null, participants: 1, tags: [], summary: "" });
    const out = worthListing([gh(1), gh(2), gh(3), gh(4), gh(5), gh(6, "other/repo")]);
    expect(out.filter((i) => i.url.includes("farm/")).length).toBe(MAX_PER_REPO);
    expect(out.some((i) => i.url.includes("other/repo"))).toBe(true);
  });
  it("drops small, test and non-crypto GitHub bounties", () => {
    const gh = (o: object) => ({ id: "g", source: "github" as const, title: "[Bounty] solana fix", url: "https://github.com/a/b/issues/1", prizeUsd: 100, deadline: null, participants: 1, tags: [], summary: "", ...o });
    expect(worthListing([gh({ prizeUsd: 20 }), gh({ title: "test bounty solana" }), gh({ title: "[Bounty] css fix" })])).toEqual([]);
  });
});

describe("readPage guard", async () => {
  const { readPage } = await import("../src/scanner/verdict.js");
  const { isBlockedIp } = await import("../src/scanner/safe-fetch.js");
  const never = (async () => { throw new Error("should not fetch"); }) as unknown as typeof fetch;
  it("blocks bad schemes, private names and addresses", async () => {
    for (const u of ["file:///etc/passwd", "ftp://example.com/x", "http://localhost:8080/", "http://169.254.169.254/latest/meta-data", "http://127.0.0.1/", "http://[::1]/", "http://[fdaa:0:1::3]/", "http://[::ffff:169.254.169.254]/", "http://10.0.0.5/"])
      await expect(readPage(u, never)).rejects.toThrow();
  });
  it("blocks hosts that resolve to private addresses", async () => {
    await expect(readPage("https://evil.example/", never, async () => ["93.184.216.34", "10.1.2.3"])).rejects.toThrow(/not allowed/);
  });
  it("checks redirect hops and caps size", async () => {
    const redirect = (async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })) as unknown as typeof fetch;
    await expect(readPage("https://ok.example/", redirect, async () => ["93.184.216.34"])).rejects.toThrow();
    const big = (async () => new Response("x".repeat(3 * 1024 * 1024))) as unknown as typeof fetch;
    await expect(readPage("https://ok.example/", big, async () => ["93.184.216.34"])).rejects.toThrow();
    const ok = (async () => new Response("<p>hello contest</p>")) as unknown as typeof fetch;
    expect(await readPage("https://ok.example/", ok, async () => ["93.184.216.34"])).toBe("hello contest");
  });
  it("classifies ips", () => {
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    expect(isBlockedIp("fdaa::1")).toBe(true);
    expect(isBlockedIp("2606:4700::1111")).toBe(false);
  });
});
