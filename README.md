# stocks-race-24h-bot

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/zhangzy3g-code/stocks-race-24h-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/zhangzy3g-code/stocks-race-24h-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Cross-sectional momentum bot for the make.fun competition `stocks-race-24h-20261202-0400`: race a tokenized-stock trading bot live for 24 hours (paper money only, no real money is traded).

Strategy: every 120 bars, rank NVDAX/QQQX/SPYX/TSLAX by trailing 240-bar return; hold the top 2 while their return is positive, 35% of equity each, entered/exited in 2 slices; a 1.5% trailing-60-bar stop cuts sharp selloffs; otherwise it sits in cash. Long only, no leverage, deterministic.

Local official grade on the published dev window: net PnL +$7.04 on $1,000, 25 trades, max drawdown 1.28%, 0 rejected (kit `grade-local`, process driver).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=ztbgjc2e&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
