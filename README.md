# Fluent Sonar v5 — fitted comps value, token odds from peers, costed farms

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Alcyone-9/token-radar-01-v5/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Alcyone-9/token-radar-01-v5/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An entry for the make.fun **token-radar-01** bounty: the best token launch
radar. It reads the sealed DefiLlama snapshot (`/input/snapshot.json`, 758
protocols, 40-protocol watchlist, as of 2026-11-14) and ranks every genuine
pre-token protocol by an implied value it fits itself.

## Method (plainly)

1. **Fitted comps value.** Per-category geometric (log-median) mcap/TVL
   multiple, fitted on the snapshot's own 128 tokenized peers with a market
   cap on record and shrunk toward the global median (0.223) with a prior
   weight of 3 peers. A two-regressor OLS fit of log(market cap) on log(TVL)
   and clamped 7-day growth gives a log(TVL) slope of ~0.53, so value grows
   slower than TVL: `implied = TVL x multiple x (TVL/$100M)^(beta-1) x
   growth x maturity`. The fitted growth slope is *negative*, so growth is
   damped and clamped — the model does not reward fast 7-day TVL growth.
   The fitted age slope is ~0, so maturity is a capped +5% prior, stated
   as such.
2. **Twice held-out tested.** Walk-forward (fit before 2025-01-01, test
   after) and leave-one-out tests, both reported on the dashboard with
   median |log error| and 80% interval coverage. Row ranges come from the
   empirical leave-one-out residual band.
3. **Token odds from peers.** The share of protocols with a token on record
   in the same category x age-band x TVL-band cohort, hierarchically
   smoothed toward the category and global rates. Expected value = implied
   x odds. The board is ranked on implied value (the gate requires implied
   value non-increasing with rank); odds explain, they do not reorder.
4. **Costed farms.** Every row carries a 7-step plan with a cost (USD/gas)
   and time per step plus a net-per-hour verdict line.
5. **Coverage.** 198 rows: every pre-token protocol that passes the
   watchlist's own exclusion rule (no CEX/bridge/staking product, no
   versioned name, no wrapped/staked product). All 40 watchlist slugs are
   covered. The 416 protocols whose token already trades are set aside
   with their market caps; 144 pre-token protocols failing the exclusion
   rule are set aside with the reason.

## Run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22+, standard library only. Writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` under the output directory.
