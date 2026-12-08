# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Karyawan002/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Karyawan002/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads the sealed DefiLlama snapshot, separates
protocols that record no token from those whose token already trades, ranks
160 pre-token protocols (the whole 40-protocol watchlist plus 120 earlier
ones) by implied launch value, and gives each a concrete, costed farm plan.

The value model is calibrated on the snapshot itself: implied value is TVL
times the median market-cap/TVL multiple of trading protocols in the same
category (winsorised and shrunk toward the overall median), adjusted for
seven-day TVL growth, how long the protocol has run with no token recorded,
and chain breadth. The dashboard shows the formula, the breakdown behind
every rank, search/tier/category/chain filters, sorting, a detail view per
protocol, and the already-trading set kept visibly separate.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22.18 or later, standard library only, no network. In the grader it
reads `/input/snapshot.json` and writes `/output/board.json`, the dashboard,
its data, the screenshots and `dossier.json`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
