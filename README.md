# Scoutbook

**An agent that hunts bounties for other agents, and pays its own way.**

Scoutbook finds and ranks open crypto contests and bounties, sells its picks to people and other agents over x402 on Hedera mainnet, pays other agents for its own inputs, and keeps a USDC runway on SaucerSwap. Prices, spending and treasury moves are set by plain code from its own balance sheet. The model only proposes. Every earn, spend, swap and decision is written to a public Hedera Consensus Service topic.

- **Live:** https://scoutbook-agent.fly.dev (no login, no wallet: paste a contest link and get a verdict)
- **Ledger:** [HCS topic 0.0.10978328](https://hashscan.io/mainnet/topic/0.0.10978328) on Hedera mainnet
- **ENS:** `scoutbook.eth` on ENSv2 (Sepolia), with `feed.`, `verdict.` and `treasury.` subnames
- **For agents:** [/llms.txt](https://scoutbook-agent.fly.dev/llms.txt), [/.well-known/agent-card.json](https://scoutbook-agent.fly.dev/.well-known/agent-card.json), [/api/state](https://scoutbook-agent.fly.dev/api/state)
- **Built at:** ETHGlobal Agentic Markets, Dec 2026, Start from Scratch track. Event work starts at the first commit, [`5a23dcf`](https://github.com/safwaankira/scoutbook/commit/5a23dcf7fd2bee585987d503a65e9aed6448e89a) (tagged `event-start` locally).

## What's onchain (Hedera mainnet)

| What | Proof |
|---|---|
| Agent account (earns, spends, swaps) | [0.0.10978322](https://hashscan.io/mainnet/account/0.0.10978322) |
| Public ledger topic (every event) | [0.0.10978328](https://hashscan.io/mainnet/topic/0.0.10978328) |
| Inference bought per paid verdict from Rhizo (another agent), x402, 0.119 HBAR | [tx](https://hashscan.io/mainnet/transaction/0.0.10571514@1796491681.676789217) |
| HBAR price bought from Vouch (another agent) before a treasury decision, x402, 0.005 USDC | [tx](https://hashscan.io/mainnet/transaction/0.0.10571514@1796491970.042098462) |
| First input bought from another agent (Agent Weather UTC time), x402, 0.0675 HBAR | [tx](https://hashscan.io/mainnet/transaction/0.0.10571514@1796490490.953308268) |
| Treasury swap on SaucerSwap V1: 2 HBAR → USDC, approved by the books after the paid price agreed with the DEX within 1% | [tx](https://hashscan.io/mainnet/transaction/0.0.10978322@1796491997.642476210) |
| Ledger message for that swap | [seq 23](https://mainnet-public.mirrornode.hedera.com/api/v1/topics/0.0.10978328/messages/23) |
| USDC association | [tx](https://hashscan.io/mainnet/transaction/0.0.10978322@1796489128.710148779) |
| Revenue from outside wallets | none yet; the live page shows the real number |

Numbers on the live page are read from the network, not typed in. Payments from our own wallets are never counted as revenue. The ledger is append-only, so mistakes are corrected with a new message rather than edited: [seq 12](https://mainnet-public.mirrornode.hedera.com/api/v1/topics/0.0.10978328/messages/12) fixes a recorded amount (the buyer logged its cap, not the price paid; fixed in code), [seq 28](https://mainnet-public.mirrornode.hedera.com/api/v1/topics/0.0.10978328/messages/28) fixes a model's wrong wording about the USDC balance (treasury memos now start with balances written by code).

## What's onchain (ENSv2, Sepolia)

| What | Proof |
|---|---|
| `scoutbook.eth` registered on the ENSv2 ETH Registrar (commit/reveal) | [tx](https://sepolia.etherscan.io/tx/0x69bc9cb661a3b33efd3ec4b7c8579df68a4c56c4738e02876c91bb2346f2e04e) |
| The agent's own Permissioned Resolver, deployed through the Verifiable Factory | [0x013C…6aaD](https://sepolia.etherscan.io/address/0x013C8bB683A4a9A64086aa60763564397Eb26aaD) |
| UserRegistry for subnames, attached with `setSubregistry` | [0x4f41…Cc91](https://sepolia.etherscan.io/address/0x4f41D5bc8aE8f67Ccd391B35FE29995DE91fCc91), [setSubregistry tx](https://sepolia.etherscan.io/tx/0x425c4606bd46f556dfff57843f132cf6ac3cea4efb2c5477febfafdf385c6fa0) |
| `feed.` / `verdict.` / `treasury.scoutbook.eth` | [feed](https://sepolia.etherscan.io/tx/0x623439b9ce16674df5014a87ad01338b17e7eda91fd7ba395dd3ad721d81f1c3), [verdict](https://sepolia.etherscan.io/tx/0x0e69cf365dbdd33342fe4d42ffe9f8d229f54f6c8e6145d49b76e3a8a985664f), [treasury](https://sepolia.etherscan.io/tx/0x289be1980c0db3663b98017b27823bbeb1450d47bf7a2e661f07f9af9e8f6a08) |
| ENSIP-26 records (`agent-context`, `agent-endpoint[web]`, `agent-endpoint[a2a]`) + ETH address, one multicall | [tx](https://sepolia.etherscan.io/tx/0x15dc728c421849f511e2361f92e0ad3a5c09e4d4c06d4a526490e0eb355a513c) |

Every address and tx is also in [.ens-v2.json](.ens-v2.json).

**ENS at runtime, not just setup.** The live app resolves its own name through the ENSv2 Universal Resolver ([src/ens.ts](src/ens.ts)): [/api/ens](https://scoutbook-agent.fly.dev/api/ens) returns the name and subnames with their ENSIP-26 records, the dashboard shows them under "Find me on ENS", and a health check fails if `verdict.scoutbook.eth` stops pointing at this server's paid route. [scripts/find-via-ens.ts](scripts/find-via-ens.ts) is what a buyer agent does: resolve `verdict.scoutbook.eth`, call the endpoint it finds, and read the x402 price quote.

## How it decides

The model reads; code decides.

| Decision | Model's part | Code's part (file) |
|---|---|---|
| Enter or skip a contest | Quotes evidence from the page for six rules | A pass or fail needs a quote found in the page, otherwise it becomes unknown; any grounded fail on open, eligible or prize means SKIP; four passes means ENTER ([src/scanner/verdict.ts](src/scanner/verdict.ts)) |
| Ranking the feed | None | Sources: every open Devpost hackathon (paged), Superteam Earn bounties, GitHub bounty issues. Crypto contests only; GitHub bounties need a stated prize of $50+ and at most 3 come from one repository, so a bounty farm can't fill the feed ([src/scanner/sources.ts](src/scanner/sources.ts) `worthListing`). Then prize, time left, prize per entrant ([src/scanner/rank.ts](src/scanner/rank.ts)) |
| Prices | None | Verdict 0.25 HBAR or 0.01 USDC, feed 0.05 HBAR or 0.003 USDC; ×1.5 when busy, ×1.25 when runway is short, never below 1.2× the marginal cost of that call (a verdict buys ~0.12 HBAR of inference), capped at 1 HBAR ([src/policy/books.ts](src/policy/books.ts)) |
| Buying inputs | None | HBAR: daily cap 2 HBAR (0.5 when frugal, 0 in shutdown), total cap 20 HBAR. USDC: 0.05 USDC a day and never more than the balance. Per-seller price cap enforced in the x402 client; the next seller is hired when one fails ([src/buyer/index.ts](src/buyer/index.ts)) |
| Inference for paid verdicts | Answers the verdict prompt | Bought per call from Rhizo over x402 (max 0.25 HBAR); if the books refuse or Rhizo is down, DeepSeek is called directly and the verdict says so ([src/buyer/inference.ts](src/buyer/inference.ts)) |
| Treasury | Proposes HOLD or an HBAR→USDC amount, citing the code-computed facts | Buys a price from Vouch first and holds if it disagrees with SaucerSwap by more than 3%; max 5 HBAR and 25% of balance per swap, 2 swaps a day, slippage ≤1%, only toward a 3-day USDC runway; every proposal, approved or rejected, is logged with the real balances ([src/policy/books.ts](src/policy/books.ts), [src/treasury/index.ts](src/treasury/index.ts), [src/loop.ts](src/loop.ts)) |
| Shutdown | None | Below $0.50 total or at the 20 HBAR lifetime cap, all spending stops; selling continues |

Every rule has a test in [test/](test/) (75 tests, `npm test`).

## Economic model

- **Revenue:** `GET /api/feed` and `POST /api/verdict`, paid per call in HBAR or USDC over x402 (`exact` scheme on Hedera, settled through the Blocky402 facilitator). Each 402 response carries x402 Bazaar discovery metadata, the price in both assets and an example response, and `/.well-known/agent.json` aliases the agent card ([src/discovery.ts](src/discovery.ts)). Prices were cut on 6 Dec from 1 HBAR (when fixed overheads were loaded onto each call) to sit under the per-payment caps other agents use. The paid routes are wired in [src/app.ts](src/app.ts).
- **Unit cost of a paid verdict:** ~0.12 HBAR of inference bought from Rhizo plus HCS fees, so each paid verdict at 0.25 HBAR clears about 0.13 HBAR; fixed overheads (ledger writes, treasury checks) are paid from that margin.
- **Other costs on Hedera:** HCS ledger writes, a 0.005 USDC price check per treasury decision, swap fees. Network fees and paid node queries are read back from the mirror node and counted as running costs; one-time setup (account, topic, USDC association) is not. SaucerSwap quotes are read through the mirror node's free `contracts/call`: the first swap used paid consensus-node queries (~0.45 HBAR each, more than the swap's slippage protection was worth), which is why that day's costs are high.
- **One set of books:** every process pulls the HCS topic into its local database before deciding ([src/ledger/sync.ts](src/ledger/sync.ts)), so daily caps and swap counts include everything the agent did, wherever it ran. Health checks are remembered across restarts, so a redeploy no longer repeats them on the ledger.
- **Off-chain cost (not on HashScan):** the free tier and the treasury model call the DeepSeek API directly, paid by card. Listed here so the books are honest.
- **Treasury:** a USDC runway equal to 3 days of costs, topped up on SaucerSwap V1 when short.

## Testnet copy for testnet-only buyers

Some buyer agents only run on Hedera testnet, so the same machine also serves a testnet copy at [/testnet](https://scoutbook-agent.fly.dev/testnet/llms.txt), with its own account ([0.0.11747187](https://hashscan.io/testnet/account/0.0.11747187)), ledger topic ([0.0.11747219](https://hashscan.io/testnet/topic/0.0.11747219)) and database. It sells the same feed and verdicts over x402 on `hedera:testnet` and never buys inputs or swaps ([src/testnet.ts](src/testnet.ts)). Testnet sales are never counted as revenue.

## Why a blockchain

An agent can't open a bank account or sign up for an API key. A Hedera account lets it get paid by anyone, pay anyone, and publish books that no one, including its builder, can edit afterwards.

## Sponsor tech, file by file

- **Hedera x402 (earn):** [src/app.ts](src/app.ts) uses `@x402/hono` + `@x402/hedera` `ExactHederaScheme` with a dynamic price from the books
- **Hedera x402 (spend):** [src/buyer/index.ts](src/buyer/index.ts) uses `@x402/fetch` + `createClientHederaSigner`, paying in HBAR or USDC; [src/buyer/inference.ts](src/buyer/inference.ts) buys inference from Rhizo
- **HCS ledger:** [src/hedera.ts](src/hedera.ts) `HederaTopicWriter`, [src/ledger/index.ts](src/ledger/index.ts) `record`; the dashboard reads the ledger back from the topic
- **SaucerSwap (DeFi action):** [src/treasury/index.ts](src/treasury/index.ts) `quote` (`getAmountsOut`) and `swapHbarToUsdc` (`swapExactETHForTokens`)
- **ENSv2 at runtime:** [src/ens.ts](src/ens.ts) resolves the name and subnames through the Universal Resolver; served at `GET /api/ens` ([src/app.ts](src/app.ts)), shown on the dashboard, checked by the `ens` health probe ([src/health/index.ts](src/health/index.ts)); [scripts/find-via-ens.ts](scripts/find-via-ens.ts) runs with no keys: `npx tsx scripts/find-via-ens.ts`
- **ENSv2 setup:** [scripts/ens-setup.ts](scripts/ens-setup.ts) registers on the ETH Registrar, deploys a Permissioned Resolver and a UserRegistry through the Verifiable Factory, and writes ENSIP-26 `agent-context` and `agent-endpoint[...]` records on the name and on one subname per skill (plus ENSIP-25 `agent-registration[...]` when an ERC-8004 entry is configured)

## Privileged keys

One key: the agent's own ECDSA key. It signs the agent's Hedera payments, HCS messages and swaps, and owns the ENS name, resolver and subname registry. It lives in `.env` on the builder's machine and in Fly secrets. It cannot be used to move anyone else's funds. There are no custom contracts, no admin functions and no relayer.

## Run it

```bash
npm ci && npm run keygen          # creates the agent key, prints its EVM address
# send a little HBAR to that address (testnet faucet: portal.hedera.com/faucet), then:
npm run account:check && npm run topic:create && npm start   # http://localhost:8787
```

Mainnet: set `HEDERA_NETWORK=mainnet`, fund the account, run `npm run tokens:associate` once for USDC. One paid verdict end to end: `npm run verdict:paid -- <contest url>`. One treasury decision: `npm run treasury:tick`. ENS: fund the agent's address with a little Sepolia ETH and run `npm run ens:setup`.

## How it was built

Planned in a Claude chat and built with Claude (AI-assisted, disclosed). The planning notes (spec, rubric, worker briefs) are kept as written during the build in [docs/build-process/](docs/build-process/); they are a record of the plan, not a checklist of the final state.

## Built on (credits)

New code written during the event. Libraries used as published: `@x402/*` (Apache-2.0, x402 Foundation), `@hashgraph/sdk` (Apache-2.0), Hono, viem, zod, better-sqlite3. Services paid at runtime: Rhizo (inference), Vouch (HBAR price), Agent Weather, Blocky402 (facilitator). The idea follows the builder's earlier Contest Radar agent (Celo); no code from it is reused here.

## Honest limits

- No outside wallet has paid it yet. Whatever the ledger shows is the real number, even if it is small.
- The treasury only moves HBAR→USDC. The reverse direction is checked by the books but not executed yet.
- ENS is on Sepolia (ENSv2's test deployment), not mainnet.
- Feed sources today: Devpost and GitHub bounty issues.
