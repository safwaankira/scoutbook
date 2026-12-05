# Instructions for worker sessions

Read SPEC.md fully before every task. Then read the task brief you were given (tasks/Txx.md).

## Always
- Do only what the task brief lists. Do not refactor, rename or "improve" anything outside it.
- Only edit files the brief names. Never touch: SPEC.md, RUBRIC.md, CLAUDE.md, .env, tasks/.
- Use only these dependencies (pinned in package.json by T01): typescript, tsx, vitest, @types/node, dotenv, zod, hono, @hono/node-server, better-sqlite3, @types/better-sqlite3, @hashgraph/sdk, @hashgraph/hedera-agent-kit, @x402/core, @x402/fetch, @x402/hedera, viem. Never add others without stopping to ask.
- After every change run, and fix failures before finishing:
  - `npm install`
  - `npm run typecheck`
  - `npm test`
- Commit after each passing step with a short message (`git commit -m "..."`). Never squash, never force-push, never rewrite history. Do not push unless the brief says so.
- Never commit secrets, keys or .env files. Never print a private key to the terminal or logs.
- Mainnet: never send a mainnet transaction unless the brief explicitly says so. Default network is `testnet`.
- If anything is ambiguous or a step fails twice: stop, do not guess, and report.

## Project facts
- Folder: ~/scoutbook (git repo, GitHub: safwaankira/scoutbook, private until submission)
- Run locally: `npm run dev` → http://localhost:8787
- Hedera network: env `HEDERA_NETWORK` = `testnet` | `mainnet`; account env `HEDERA_ACCOUNT_ID`, key env `HEDERA_PRIVATE_KEY` (ECDSA)
- Model: DeepSeek, env `DEEPSEEK_API_KEY`, model `deepseek-chat`
- Layout:
  ```
  src/
    config.ts        env parsing (zod)
    ledger/          SQLite + HCS writer + Mirror Node reader
    policy/          the books: pure functions, no I/O
    scanner/         contest sources + model reader + scoring
    seller/          x402 paid endpoints
    buyer/           x402 client + fallback routing
    treasury/        SaucerSwap decisions
    health/          self-tests
    ens/             name + record management
    web/             Hono server + static dashboard
  test/              vitest, mirrors src/
  ```

## Report format (end of every task)
TASK: <ID>
STATUS: done | blocked
FILES CHANGED: <paths>
COMMANDS RUN + RESULT: <each>
ACCEPTANCE CHECKS: <each, pass/fail>
COMMITS: <hash + message>
NOTES / QUESTIONS: <anything unclear>
