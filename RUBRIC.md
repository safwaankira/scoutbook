# Rubric — Scoutbook
Target: 8.5 / 10 weighted. Max rounds: 3 per task.

| Criterion | Weight | 10 looks like | Score |
|-----------|--------|---------------|-------|
| Works end to end | 30% | Every acceptance check in SPEC.md passes on mainnet; live URL works with no login | |
| Sponsor depth (Hedera ×2, ENS) | 25% | HTS/HCS/x402/SaucerSwap carry the main flow; ENS used for discovery + payment prefs, not decoration; README names file:line for each | |
| Economic truth | 15% | Real outside revenue, real paid inputs, ledger reconciles with HashScan to the tinybar; honest numbers even if small | |
| Agent decisions | 10% | Model proposes, policy code decides; allowed AND rejected actions shown; reasons logged on HCS | |
| Demo-ready | 10% | README order: one line, what's new, onchain table, hard parts, run in ≤3 steps, credits; ≤5 min video, ≤60 s cut | |
| Code quality | 10% | Small typed modules, tests for policy and ledger, no dead code, no secrets | |
| AI-judge ready | gate | `event-start` tag, small commits, no mocks in the demo path, every claim links to a file/test/tx, privileged keys named, "why a blockchain" line | |
