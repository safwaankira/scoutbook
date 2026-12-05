// Machine-readable descriptions of the paid routes, so other agents' planners can pick them:
// x402 Bazaar discovery extensions (indexed by the facilitator after a settled payment),
// example outputs, and the text shown in the 402 response, llms.txt and the agent card.

export const FEED_DESCRIPTION =
  "Ranked list of open crypto hackathons, contests and bounties (prize, deadline, score and why), refreshed hourly. Use it to find paid work worth entering.";
export const VERDICT_DESCRIPTION =
  "Send one contest or bounty URL; get ENTER, MAYBE or SKIP with six checks (open, real prize, eligible, fair judging, not crowded, worth the hours), each backed by a quote copied from the page or marked unknown.";

export const FEED_EXAMPLE = {
  at: "2026-12-05T20:00:00.000Z",
  count: 1,
  errors: [],
  items: [
    {
      id: "github:example/bounties#4339",
      source: "github",
      title: "[Bounty] [Escrowed $600 USDC] Prevent aliasing mutable ref-cell bitmask collision",
      url: "https://github.com/example/bounties/issues/4339",
      prizeUsd: 600,
      deadline: null,
      participants: 2,
      tags: ["bounty", "solana"],
      summary: "Escrowed bounty for a fix with tests.",
      score: 58,
      why: ["prize $600", "$300 per entrant"],
    },
  ],
};

export const VERDICT_EXAMPLE = {
  call: "MAYBE",
  checks: [
    { rule: "open", pass: true, evidence: "Open [Bounty] [Escrowed $600 USDC]" },
    { rule: "real_prize", pass: true, evidence: "Reward: $600 USDC" },
    { rule: "eligible", pass: null, evidence: "" },
    { rule: "fair_judging", pass: false, evidence: "manual pull requests from human engineers are not reviewed on this mirror" },
    { rule: "not_crowded", pass: null, evidence: "" },
    { rule: "worth_hours", pass: null, evidence: "" },
  ],
  model: "deepseek/deepseek-v4.1-flash",
  inference: { via: "rhizo-x402", paid: 0.119, asset: "HBAR", txId: "0.0.10571514@1796491681.676789217" },
  input: { url: "https://github.com/example/bounties/issues/4339", chars: 5400 },
  at: "2026-12-05T20:39:00.000Z",
};

/** x402 Bazaar discovery extension, same shape the Blocky402 catalog serves for other Hedera sellers. */
export function bazaar(kind: "feed" | "verdict") {
  const input =
    kind === "feed"
      ? { type: "http", method: "GET" }
      : { type: "http", method: "POST", bodyType: "json", body: { url: "https://github.com/example/bounties/issues/4339" } };
  const inputSchema =
    kind === "feed"
      ? { type: "object", required: ["type", "method"], properties: { type: { type: "string", const: "http" }, method: { type: "string", enum: ["GET"] } } }
      : {
          type: "object",
          required: ["type", "method", "body"],
          properties: {
            type: { type: "string", const: "http" },
            method: { type: "string", enum: ["POST"] },
            bodyType: { type: "string", enum: ["json"] },
            body: {
              type: "object",
              properties: {
                url: { type: "string", format: "uri", description: "Public page of one contest or bounty" },
                text: { type: "string", description: "Or the contest rules as text (40 to 12000 characters)" },
              },
            },
          },
        };
  return {
    bazaar: {
      info: { input, output: { type: "json", example: kind === "feed" ? FEED_EXAMPLE : VERDICT_EXAMPLE } },
      schema: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        required: ["input"],
        properties: { input: inputSchema },
      },
    },
  };
}
