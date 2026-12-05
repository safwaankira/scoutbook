// Treasury: keep a USDC runway so the agent can keep paying its costs when HBAR moves.
// The model proposes; policy/books.ts approves or rejects; only approved swaps execute on SaucerSwap V1.
import { ContractExecuteTransaction, ContractId, Hbar, HbarUnit, type Client } from "@hashgraph/sdk";
import { decodeAbiParameters, encodeFunctionData, parseAbi } from "viem";
import { approveSwap, explain, usdcTarget, MAX_SWAP_HBAR, type BooksState, type SwapProposal } from "../policy/books.js";
import { mirrorBase, USDC } from "../config.js";

export const SAUCERSWAP_V1_ROUTER = { mainnet: "0.0.3045981" } as const;
export const WHBAR = { mainnet: "0.0.1456986" } as const;

const abi = parseAbi([
  "function getAmountsOut(uint amountIn, address[] path) view returns (uint[] amounts)",
  "function swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) payable returns (uint[] amounts)",
]);

const evm = (id: string) => `0x${ContractId.fromString(id).toSolidityAddress()}` as `0x${string}`;

export type Proposal = (SwapProposal & { reason: string }) | { direction: "HOLD"; amountHbar: 0; slippageBps: 0; reason: string };

const SYSTEM = `You manage the treasury of an AI agent that earns and spends HBAR. Keep a USDC runway so it can pay its costs if HBAR falls.
You may only propose: {"direction":"HBAR_TO_USDC","amountHbar":<number>,"slippageBps":<int>,"reason":"..."} or {"direction":"HOLD","amountHbar":0,"slippageBps":0,"reason":"..."}.
Return JSON only. Code checks your proposal against hard limits and may reject it.
In "reason", cite only the exact numbers under "facts" (e.g. "USDC $0.22 vs $0.33 target"). Never describe a balance as zero, empty, low or high in words.`;

/** The numbers the model must reason from, computed in code. Also written to the ledger next to the model's reason. */
export function treasuryFacts(s: BooksState) {
  const target = usdcTarget(s);
  const r = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
  return { usdcBalanceUsd: r(s.usdcBalance), usdcTargetUsd: r(target), usdcGapUsd: r(Math.max(0, target - s.usdcBalance)), hbarBalance: r(s.hbarBalance, 2), hbarUsd: r(s.hbarUsd, 5) };
}

export const factLine = (s: BooksState) => { const f = treasuryFacts(s); return `USDC $${f.usdcBalanceUsd} vs $${f.usdcTargetUsd} target, ${f.hbarBalance} HBAR at $${f.hbarUsd}`; };

/** Rule-based fallback proposal when no model key is set: top up USDC toward the runway target. */
export function ruleProposal(s: BooksState): Proposal {
  const gapUsd = usdcTarget(s) - s.usdcBalance;
  if (gapUsd <= 0) return { direction: "HOLD", amountHbar: 0, slippageBps: 0, reason: "USDC runway already covers 3 days of costs" };
  const amountHbar = Math.round(Math.min(gapUsd / s.hbarUsd, s.hbarBalance * 0.2, MAX_SWAP_HBAR) * 1e4) / 1e4;
  return { direction: "HBAR_TO_USDC", amountHbar, slippageBps: 50, reason: `USDC runway short by $${gapUsd.toFixed(2)}` };
}

export async function modelProposal(s: BooksState, quoteUsdcPerHbar: number, opts: { apiKey?: string; model: string; f?: typeof fetch }): Promise<Proposal> {
  if (!opts.apiKey) return ruleProposal(s);
  const f = opts.f ?? fetch;
  const r = await f("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: opts.model, temperature: 0, response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: JSON.stringify({ facts: treasuryFacts(s), books: s, summary: explain(s), usdcTarget: usdcTarget(s), saucerswapQuoteUsdcPerHbar: quoteUsdcPerHbar, oracleUsdPerHbar: s.hbarUsd }) },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) return { ...ruleProposal(s), reason: `model ${r.status}; rule fallback` };
  const j = (await r.json()) as { choices: { message: { content: string } }[] };
  try {
    const p = JSON.parse(j.choices[0].message.content) as Proposal;
    if (p.direction !== "HBAR_TO_USDC" && p.direction !== "HOLD") throw new Error("direction");
    const reason = String(p.reason ?? "").slice(0, 160);
    if (p.direction === "HOLD") return { direction: "HOLD", amountHbar: 0, slippageBps: 0, reason };
    return { direction: "HBAR_TO_USDC", amountHbar: Number(p.amountHbar) || 0, slippageBps: Math.round(Number(p.slippageBps) || 0), reason };
  } catch {
    return { ...ruleProposal(s), reason: "unparseable model reply; rule fallback" };
  }
}

/** Router quote, USDC (6dp) out for `hbar` in. Read through the Mirror Node's free eth_call simulation:
 *  a consensus-node ContractCallQuery costs ~0.45 HBAR per call, more than a small swap is worth. */
export async function quote(hbar: number, f: typeof fetch = fetch): Promise<bigint> {
  const amountIn = BigInt(Math.round(hbar * 1e8));
  const data = encodeFunctionData({ abi, functionName: "getAmountsOut", args: [amountIn, [evm(WHBAR.mainnet), evm(USDC.mainnet)]] });
  const r = await f(`${mirrorBase("mainnet")}/api/v1/contracts/call`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: evm(SAUCERSWAP_V1_ROUTER.mainnet), data, estimate: false, block: "latest" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`quote ${r.status}`);
  const { result } = (await r.json()) as { result: `0x${string}` };
  const [amounts] = decodeAbiParameters([{ type: "uint256[]" }], result);
  return amounts[amounts.length - 1];
}

/** Executes an approved HBAR→USDC swap. Throws if the proposal was not approved. */
/** `recipientEvm` must be the account's EVM alias: SaucerSwap's token transfer to the long-zero address reverts for alias accounts. */
export async function swapHbarToUsdc(client: Client, s: BooksState, p: SwapProposal, recipientEvm: `0x${string}`): Promise<{ txId: string; minOut: bigint }> {
  const d = approveSwap(s, p);
  if (!d.ok) throw new Error(`policy rejected: ${d.reason}`);
  const out = await quote(p.amountHbar);
  const minOut = (out * BigInt(10_000 - p.slippageBps)) / 10_000n;
  const data = encodeFunctionData({
    abi, functionName: "swapExactETHForTokens",
    args: [minOut, [evm(WHBAR.mainnet), evm(USDC.mainnet)], recipientEvm, BigInt(Math.floor(Date.now() / 1000) + 300)],
  });
  const tx = await new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(SAUCERSWAP_V1_ROUTER.mainnet))
    .setGas(300_000)
    .setPayableAmount(Hbar.from(p.amountHbar, HbarUnit.Hbar))
    .setFunctionParameters(Buffer.from(data.slice(2), "hex"))
    .execute(client);
  await tx.getReceipt(client);
  return { txId: tx.transactionId.toString(), minOut };
}

/** Pulls a USD-per-HBAR number out of an oracle's JSON (field names vary by seller). */
export function extractPrice(data: unknown): number | null {
  const keys = ["price", "median", "value", "usd", "rate", "mid"];
  const seen: unknown[] = [data];
  while (seen.length) {
    const v = seen.shift();
    if (!v || typeof v !== "object") continue;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (keys.includes(k.toLowerCase())) { const n = Number(x); if (n > 0 && n < 100) return n; }
      if (x && typeof x === "object") seen.push(x);
    }
  }
  return null;
}
