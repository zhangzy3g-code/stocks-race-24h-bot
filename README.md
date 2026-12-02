# stocks-race-24h-bot

Cross-sectional momentum bot for the make.fun competition
`stocks-race-24h-20261202-0400`: race a tokenized-stock trading bot live for
24 hours (paper money only, no real money is traded).

Strategy: every 120 bars, rank NVDAX/QQQX/SPYX/TSLAX by trailing 240-bar
return; hold the top 2 while their return is positive, 35% of equity each,
entered/exited in 2 slices; a 1.5% trailing-60-bar stop cuts sharp selloffs;
otherwise it sits in cash. Long only, no leverage, deterministic.

Local official grade on the published dev window: net PnL +$7.05 on $1,000,
25 trades, max drawdown 1.28% (kit `grade-local`, process driver).
