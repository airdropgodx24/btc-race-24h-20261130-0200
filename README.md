# BTC race momentum bot

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/airdropgodx24/btc-race-24h-20261130-0200/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/airdropgodx24/btc-race-24h-20261130-0200/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

A long-only momentum bot for the make.fun competition "Race a BTC trading bot live for 24 hours". It trades CBBTC against USDC on one-minute bars using the agent-fun/bars-replay/v1 protocol.

## Strategy

- Tracks CBBTC closes and maintains a fast EMA (40 bars) and a slow EMA (160 bars), each seeded from the mean of its first span of closes.
- Enters with 99% of cash only when flat, the fast EMA sits above the slow EMA, the 60-bar return clears 50 bps, and at least 30 bars have passed since the last exit.
- Exits the whole position on a 100 bps trailing stop from the peak close since entry, or a 200 bps hard stop below the entry fill price.
- If no buy has filled by bar 1200 and the trend is still up with a positive 60-bar return, it takes a late entry so the race window sees at least one trade.
- Deterministic: no clock, no environment, no randomness, no network.

## Run

```
node main.ts
```

The bot reads hello, batch, and done JSON lines on stdin and writes one reply line per batch on stdout.

Competition: https://make.fun/bounty/btc-race-24h-20261130-0200
