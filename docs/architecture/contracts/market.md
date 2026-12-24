# Контракт: market

Поставщик `market`. Потребители: `curve`, `liquidity`, `wallet`, `swap`, `simulate`, `api`. SPEC §3, §5.5, §5.6, §6.1, §13.

~~~ts
interface Quoter {
  /** null — маршрута нет. CETUS_TIDE исключён всегда. */
  quote(from: string, to: string, amountIn: bigint): Promise<Quote | null>;
}
interface Quote {
  amountIn: bigint; amountOut: bigint;
  feePct: number;            // f из SPEC §6.2: комиссия маршрута за одну сторону
  dexes: string[];
  router: unknown;           // ответ findRouters (V3), нужен только swap; null — from и to одна монета
  at: string;
}

interface MarketData {
  pools(coinType: string): Promise<Pool[]>;
  /** Часовые свечи в USD. coinType — чья цена: пул отдаёт обе монеты (ADR-0013). */
  candles(pool: string, o: { coinType: string; before?: string; limit: number }): Promise<Candle[]>;
  search(ticker: string): Promise<TokenHit[]>;                                      // A-22
  /** A-23, ADR-0032. Нет цены — нет ключа или null; volume24hUsd: null — оборот неизвестен. */
  priceUsd(coinTypes: string[]): Promise<Record<string, { usd: number; volume24hUsd: number | null } | null>>;
}
/** P1, ADR-0010: сделки пула за 24 ч, сколько отдал GeckoTerminal. side — относительно coinType. */
interface TradeFeed { trades(pool: string, coinType: string): Promise<Trade[]> }
interface Trade { at: string; address: string; side: "buy" | "sell"; usd: number }
interface Pool { address: string; dex: string; pair: string; feePct: number | null;
                 tvlUsd: number; volume24hUsd: number; createdAt: string | null }  // null — дата неизвестна (ADR-0013)
interface Candle { at: string; open: number; high: number; low: number; close: number;
                   volumeUsd?: number }     // оборот часа, только для графика (ADR-0027)
interface TokenHit { coinType: string; symbol: string; liquidityUsd: number; createdAt: string | null }   // null — у одного из пулов нет даты
~~~

- На `429` — повтор с паузой до 2 раз, потом исключение `UPSTREAM_UNAVAILABLE`; старый кэш отдаёт `api`.
- «Нет маршрута» (`null`) и «сбой API» (исключение) различаются: первое — `danger`, второе — `unknown` (SPEC §5.2).
- Одна и та же монета в `from` и `to` (USDC → USDC): обмена нет, `amountOut = amountIn`, `feePct: 0`, `dexes: []`, `router: null`; запрос к Cetus не уходит.
- `symbol` и `pair` — недоверенный текст (INV-16).
