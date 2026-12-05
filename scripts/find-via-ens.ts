// What another agent does: find Scoutbook's paid verdict endpoint through ENSv2, then ask it for a price.
// No payment is made; the x402 402 response carries the quote. Usage: npx tsx scripts/find-via-ens.ts [name]
import { resolveAgent } from "../src/ens.js";
import type { Config } from "../src/config.js";

// Needs no keys or .env: only a Sepolia RPC (public default) and the name.
const c = { ENS_NAME: process.env.ENS_NAME ?? "scoutbook.eth", SEPOLIA_RPC_URL: process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com" } as Config;
const name = process.argv[2] ?? `verdict.${c.ENS_NAME}`;
const e = await resolveAgent(c, name);
console.log(`${name} → ${e.web ?? "(no agent-endpoint[web])"}`);
console.log(`agent-context: ${(e.context ?? "").split("\n")[0]}`);
if (!e.web) process.exit(1);
const r = await fetch(e.web, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "https://ethglobal.com/events/agenticmarkets" }) });
const req = r.headers.get("payment-required");
if (r.status === 402 && req) {
  const q = JSON.parse(Buffer.from(req, "base64").toString("utf8")) as { accepts: { network: string; asset: string; amount: string; payTo: string }[] };
  for (const a of q.accepts) console.log(`402 quote: ${a.asset === "0.0.0" ? `${Number(a.amount) / 1e8} HBAR` : `${a.amount} of ${a.asset}`} on ${a.network}, pay to ${a.payTo}`);
} else console.log(`status ${r.status}`);
process.exit(0);
