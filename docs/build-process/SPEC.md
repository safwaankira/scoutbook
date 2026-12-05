# Scoutbook

## Goal
A contest-hunting AI agent on Hedera mainnet that runs its own books. It finds and ranks open crypto contests and bounties, sells its picks to people and other agents over x402, pays for its own inputs, manages its own treasury on SaucerSwap, and can be found and paid by name through ENS. Every earn, spend and treasury decision is public on HashScan and HCS.

One line for judges: **"An agent that hunts bounties for other agents, and pays its own way."**

## Type
build (ETHGlobal Agentic Markets, Start from Scratch track, solo)

## Prize tracks (max 3)
| Track | Prize | What we must show |
|---|---|---|
| Hedera Most Profitable Agent | $4k / $2k / $1k | Own Hedera account that earns AND spends; ≥1 payment from someone else; ≥1 paid input; revenue+cost ledger on HashScan; README with economic model; ≤5 min video |
| Hedera Smartest DeFi Agent | $4k / $2k / $1k | AI decides and executes ≥1 DeFi action on Hedera (swap on SaucerSwap); README on how it decides; ≤5 min video |
| ENS: Best Integration of AI Agents with ENSv2 | $2k / $1.5k / $1k / $500 | Agent names registered on Sepolia (mainnet = bonus) that resolve; ENS clearly improves discovery/identity; live demo link (video alone fails); no hard-coded values |

Extra points we go for: mainnet revenue; earning from other teams' agents; ledger + decision log on HCS; on-chain identity (ERC-8004 or HCS-14); guardrails in code; live data; pays for its own data via x402.

## The difference vs near-twins
- AgentRouter (Hedera winner, ETHGlobal Lisbon 2026): inference marketplace. Rebalanced: DeFi vault agent paying for yield data over x402.
- **Ours:** sells contest intelligence (a product people already pay attention to), and its **prices, spending and treasury change with its own balance**. The one enforced difference: *a budget policy in code that the agent cannot talk its way around*.

## Named user and real problem
Safwaan, a solo builder in Kolkata, enters 200+ contests a year and has 1 win; most losses were picking the wrong contest or missing it. Other agents (bounty bots, hackathon agents) have the same problem and can pay per answer.

## Hard rules
- Start from Scratch track: all project code written from 3 Dec 2026 17:00 UTC onwards. Open-source libraries and official templates are allowed; no code copied from contest-radar or other own repos. Tag the first commit `event-start`. Small, honest commits; never squash.
- Up to 3 sponsor SDKs (Hedera, ENS, + Hedera counts once).
- Spending caps, price floors and swap limits live in code (`src/policy/`), never only in prompts.
- No Solidity. If any contract becomes necessary, stop and ask (ETHSkills + second-model review + Ultrafuzz rules apply).
- Model calls: DeepSeek API only.
- Keys never committed; `.env` is git-ignored. The agent's key lives only on the Mac and in Fly secrets.
- Mainnet funds: the user funds the agent once (≈$5 of HBAR). Hard cap in code: agent never spends more than 20 HBAR total without a code change.
- Hosting: Fly.io, one small machine, under $10/month across all the user's Fly usage.
- GitHub: repo under safwaankira, pushes kept few (batch commits locally).

## Stack
- Node 22, TypeScript, npm, `tsx` for running, `vitest` for tests
- Hedera: `@hashgraph/sdk`, `@hashgraph/hedera-agent-kit` (Apache-2.0), Mirror Node REST
- Payments: `@x402/core`, `@x402/fetch`, `@x402/hedera` (exact scheme), Blocky402 facilitator (Hedera mainnet + testnet)
- DeFi: SaucerSwap (Hedera) via its public router through Hashio JSON-RPC (`viem`)
- ENS: `viem` + ENS Sepolia contracts (ENSv2 deployments page), records per ENSIP-25 / ENSIP-26 / ENSIP-31
- Web: Hono server + one static HTML dashboard (no framework)
- Storage: SQLite (`better-sqlite3`) for local state; HCS topics are the public record
- Model: DeepSeek `deepseek-chat`, JSON mode

## Architecture (first cut)
1. **Scanner**: pulls open contests from free sources (poidh, GitHub bounty issues, Devpost/DoraHacks/ETHGlobal listings, Reddit). DeepSeek reads each post; code scores it.
2. **Seller**: `GET /api/feed` (ranked list) and `POST /api/verdict` (enter/skip on one contest), paid per call over x402 on Hedera; small free tier for humans.
3. **Buyer**: pays other x402 sellers on Hedera for inputs; if one fails, tries the next one in its list ("hires another agent").
4. **Policy (the books)**: reads balance + 24h revenue/cost; sets price, daily spend cap, which paid inputs are allowed, and shutdown. Pure functions, unit-tested.
5. **Treasury**: keeps a runway target in USDC; DeepSeek proposes, policy approves or rejects, then one SaucerSwap swap. Both allowed and rejected decisions logged.
6. **Ledger**: every earn/spend/swap/decision → SQLite + HCS topic; dashboard reads Mirror Node.
7. **Health**: each run self-tests its own endpoints and payment path; status shown on dashboard and in ENS `agent-context`.
8. **Identity**: `scoutbook.eth` on Sepolia with subnames `feed.`, `verdict.`, `treasury.`; ENSIP-26 `agent-context` + `agent-endpoint[mcp|web]`; ENSIP-25 link to its registry entry; ENSIP-31 payment preferences (Hedera, HBAR/USDC).

## Acceptance criteria
- [ ] Live URL loads with no login, wallet or install and shows: balance, revenue, costs, last 20 ledger rows with HashScan links, last treasury decision, health status
- [ ] ≥1 mainnet x402 payment received from a wallet that is not ours (HashScan link)
- [ ] ≥1 mainnet x402 payment made by the agent for an input (HashScan link)
- [ ] ≥1 SaucerSwap mainnet swap decided by the agent, plus ≥1 proposal rejected by policy, both on HCS
- [ ] Ledger topic on HCS with every event of the demo period
- [ ] `scoutbook.eth` (or chosen name) + 3 subnames resolve on Sepolia with ENSIP-25/26 records; demo resolves them live
- [ ] `npm test` passes; policy has tests for every rule
- [ ] README: one-line pitch, what's new, onchain table (accounts, topics, txs), economic model, how it decides, run in ≤3 steps, built-on credits
- [ ] Video ≤5 min (cut ≤60 s version for X), captions readable on mute

## Task queue
| ID | Task | Owner | Status | Score |
|----|------|-------|--------|-------|
| T01 | Repo scaffold, accounts, env, `event-start` tag | Claude Code (Mac) | queued | |
| T02 | Ledger: SQLite + HCS topic + Mirror Node reader | Claude Code | queued | |
| T03 | Policy module (the books), fully unit-tested | Claude Code | queued | |
| T04 | Scanner + DeepSeek reader + scoring | Claude Code | brief after T01 | |
| T05 | x402 seller endpoints on Hedera via Blocky402 | Claude Code | brief after T02 | |
| T06 | x402 buyer + fallback routing | Claude Code | brief after research R1 | |
| T07 | Treasury agent on SaucerSwap | Claude Code | brief after research R2 | |
| T08 | Health checks | Claude Code | | |
| T09 | ENS names + records on Sepolia | Claude Code | brief after research R3 | |
| T10 | Dashboard + Fly deploy | Claude Code | | |
| T11 | README, pre-judge, video | Claude (chat) + Claude Code | | |

## Open research (done in chat before the matching brief)
- R1: which x402 sellers exist on Hedera **mainnet** that the agent can pay for a real input (data, inference). Fallback: another team's agent found in the event Discord.
- R2: SaucerSwap mainnet router address, HBAR/USDC pool, slippage handling, minimum sizes.
- R3: ENSv2 on Sepolia: how to register a name + subnames today; which registry the ENSIP-25 record points to (ERC-8004 on Sepolia vs HCS-14).

## Decisions (from the grill)
- Network: Hedera **mainnet** for the agent (testnet for development).
- Tracks: Most Profitable Agent, Smartest DeFi Agent, ENS. Uniswap dropped (not on Hedera).
- Name: **Scoutbook** (`scoutbook.eth` on Sepolia; mainnet name only if cheap).
- Builder: Claude Code on the Mac from task briefs written in chat; judged in chat.

## Progress log
- 2026-12-04 — spec written; T01–T03 briefs ready.

## Open questions for the user
- Which wallet funds the agent's mainnet account (HashPack recommended)?
