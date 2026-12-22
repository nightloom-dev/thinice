# ADR-0013: Candles per coin, the price before a trade, pools without a date

Accepted, 2026-12-22.

## Context

1. GeckoTerminal returns the price of the pool's base coin by default. The pool `DMC / LOFI` gives 0.0084, the price of
   DMC. With `token=<LOFI type>` it gives 0.0287. If our coin is second, entry timing uses the wrong price.
2. For a past trade, the close of the hour that is still running at that moment is the future. A purchase at 12:01
   before a pump looks like FOMO, and one at the top at 12:20 looks fine if the price falls by 13:00.
3. For some pools GeckoTerminal has no creation date and returns 1970-01-01: 17 of 20 SUI pools, 11 of 20 DEEP, 10 of 20
   CETUS. Such a pool became the "first pool".

## Options

Minute candles would be more exact but cost one more request per trade, and the GeckoTerminal limit is the bottleneck.

## Decision

- `candles()` takes the coin and passes it as `token`.
- With `priceUsd`, `entryTiming` uses only the hours that had closed by the trade, and the price itself is the last point.
- `wallet` passes the price before the trade, not the execution price. The trade's own price impact is the "Too big"
  mistake and must not be counted again as FOMO. Outside Cetus the price before can't be read, so the execution price is
  used. "Too big" isn't measured for those trades, so nothing is counted twice.
- An unknown date is `null`. If any pool has no date, the first pool is unknown and so are the clusters: buyers from the
  wrong pool would be worse. ADR-0020 takes the dates from the chain.
