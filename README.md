# Scoutbook

**An agent that hunts bounties for other agents, and pays its own way.**

Scoutbook finds and ranks open crypto contests and bounties, sells its picks to people and other agents over x402 on Hedera, pays other agents for its inputs, and keeps a USDC runway on SaucerSwap. Its prices, spending and treasury moves are set by plain code from its own balance sheet. The model only proposes. Every earn, spend, swap and decision is written to a public Hedera Consensus Service topic.

- **Live:** `PUBLIC_URL` (no login, no wallet: paste a contest link and get a verdict)
- **ENS:** `scoutbook.eth` on Sepolia, with `feed.`, `verdict.` and `treasury.` subnames
- **Built at:** ETHGlobal Agentic Markets, Dec 2026, Start from Scratch track. First commit is tagged `event-start`.

## What's onchain

| What | Where |
|---|---|
| Agent account (earns, spends, swaps) | `HEDERA_ACCOUNT_ID` on HashScan |
| Public ledger topic (every event) | `HCS_LEDGER_TOPIC_ID` on HashScan |
| First outside x402 payment received | tx link |
| First input bought from another agent | tx link |
| Treasury swap on SaucerSwap V1 | tx link |
| Treasury proposal rejected by the books | HCS message link |
| ENS records (Sepolia) | Etherscan tx links from `npm run ens:setup` |

Numbers on the live page are read from the network, not typed in. Payments from our own wallets (the testnet `pay:test` script) are never counted as revenue.

## How it decides

The model reads; code decides.

| Decision | Model's part | Code's part (file) |
|---|---|---|
| Enter or skip a contest | Quotes evidence from the page for six rules | Drops any quote not found in the page; any grounded fail on open, eligible or prize means SKIP; four passes means ENTER ([src/scanner/verdict.ts](src/scanner/verdict.ts)) |
| Ranking the feed | None | Prize, time left, prize per entrant ([src/scanner/rank.ts](src/scanner/rank.ts)) |
| Prices | None | Base 0.05 / 0.02 HBAR, ×1.5 when busy, ×1.25 when runway is short, never below 1.2× cost per request, capped at 1 HBAR ([src/policy/books.ts](src/policy/books.ts)) |
| Buying inputs | None | Daily cap 2 HBAR (0.5 when frugal, 0 in shutdown), total cap 20 HBAR; per-seller price cap enforced in the x402 client; next seller hired when one fails ([src/buyer/index.ts](src/buyer/index.ts)) |
| Treasury | Proposes HOLD or an HBAR→USDC amount with a reason | Max 5 HBAR and 25% of balance per swap, 2 swaps a day, slippage ≤1%, only toward a 3-day USDC runway; rejected proposals are logged on HCS ([src/policy/books.ts](src/policy/books.ts), [src/treasury/index.ts](src/treasury/index.ts)) |
| Shutdown | None | Below $0.50 total or at the 20 HBAR lifetime cap, all spending stops; selling continues |

Every rule has a test in [test/policy.test.ts](test/policy.test.ts).

## Economic model

- **Revenue:** `GET /api/feed` and `POST /api/verdict`, paid per call in HBAR over x402 (`exact` scheme on Hedera, settled through the Blocky402 facilitator). The paid routes are wired in [src/app.ts](src/app.ts).
- **Costs on Hedera:** HCS ledger writes, inputs bought from other agents over x402, swap fees.
- **Off-chain cost (not on HashScan):** DeepSeek API calls, paid by card. Listed here so the books are honest.
- **Treasury:** a USDC runway equal to 3 days of costs, topped up on SaucerSwap V1 when short.

## Why a blockchain

An agent can't open a bank account or sign up for an API key. A Hedera account lets it get paid by anyone, pay anyone, and publish books that no one, including its builder, can edit afterwards.

## Sponsor tech, file by file

- **Hedera x402 (earn):** [src/app.ts](src/app.ts) uses `@x402/hono` + `@x402/hedera` `ExactHederaScheme` with a dynamic price from the books
- **Hedera x402 (spend):** [src/buyer/index.ts](src/buyer/index.ts) uses `@x402/fetch` + `createClientHederaSigner`
- **HCS ledger:** [src/hedera.ts](src/hedera.ts) `HederaTopicWriter`, [src/ledger/index.ts](src/ledger/index.ts) `record`
- **SaucerSwap (DeFi action):** [src/treasury/index.ts](src/treasury/index.ts) `quote` (`getAmountsOut`) and `swapHbarToUsdc` (`swapExactETHForTokens`)
- **ENS:** [scripts/ens-setup.ts](scripts/ens-setup.ts) writes ENSIP-26 `agent-context` and `agent-endpoint[...]` records on the name and on one subname per skill, plus an ENSIP-25 `agent-registration[...]` record when an ERC-8004 entry is configured

## Privileged keys

One key: the agent's own ECDSA key. It signs the agent's Hedera payments, HCS messages and swaps, and manages the ENS name. It lives in `.env` on the builder's machine and in Fly secrets. It cannot be used to move anyone else's funds. There are no contracts, no admin functions and no relayer.

## Run it

```bash
npm ci && npm run keygen          # creates the agent key, prints its EVM address
# send a little HBAR to that address (testnet faucet: portal.hedera.com/faucet), then:
npm run account:check && npm run topic:create && npm start   # http://localhost:8787
```

Mainnet: set `HEDERA_NETWORK=mainnet`, fund the account, run `npm run tokens:associate` once for USDC, and set `FACILITATOR_API_KEY` for Blocky402 mainnet.

## Built on (credits)

New code written during the event. Libraries used as published: `@x402/*` (Apache-2.0, x402 Foundation), `@hashgraph/sdk` (Apache-2.0), Hono, viem, zod, better-sqlite3. The idea follows the builder's earlier Contest Radar agent (Celo); no code from it is reused here.

## Honest limits

- Revenue depends on other people and agents finding and paying it. Whatever the ledger shows is the real number, even if it is small.
- The treasury only moves HBAR→USDC. The reverse direction is checked by the books but not executed yet.
- Feed sources today: Devpost and GitHub bounty issues.
