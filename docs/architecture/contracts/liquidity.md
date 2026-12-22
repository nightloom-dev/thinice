# Контракт: liquidity

Поставщик `liquidity`. Потребители: `api`, `web`, `verdict`, `clusters` (первый пул). SPEC §5.5, §5.6.

~~~ts
interface LiquidityReport {
  pools: Pool[];                 // contracts/market.md
  mainPool: string | null;       // свечи и симуляция
  firstPool: string | null;      // самый старый; null — дата хоть одного пула неизвестна
  tvlUsd: number;                // заявленный, GeckoTerminal
  feeCheck: Check;               // id = "pool_fee"
  entry: EntryTiming;
  candles?: Candle[];            // часовые свечи главного пула за 7 дней, по возрастанию; нет — источник отказал (ADR-0027)
  stamp: Stamp;                  // без checkpoint: GeckoTerminal его не даёт
}
interface EntryTiming {
  check: Check;                  // id = "entry"
  range24hPct: number | null;    // положение цены в диапазоне: 100 — у максимума
  range7dPct: number | null;
  change4hPct: number | null;
}
/** С sui даты пулов берутся из сети, без него — только из GeckoTerminal (ADR-0020). */
function readLiquidity(m: MarketData, coinType: string, sui?: Pick<SuiReader, 'batch'>): Promise<LiquidityReport>;
/** priceUsd — цена прямо перед сделкой; без неё берётся последняя свеча. С ней незакрытый час не читаем (ADR-0013). */
function entryTiming(candles: Candle[], at: string, priceUsd?: number): EntryTiming;
// P1, ADR-0010
function lpConcentration(sui: SuiReader, pool: Pool): Promise<Check>;   // id = "lp"; не Cetus — unknown
function volumeQuality(trades: Trade[]): Check;                         // id = "volume"
~~~

- `firstPool` нужен только кластерам: `sui` передаёт маршрут `/api/clusters`. Сеть не ответила — дата источника.
- Рабочая глубина (2% и 10%) — не здесь: `depthUsd` в `contracts/curve.md`. Экран ставит её рядом с `tvlUsd`.
- То же правило пика нужно `wallet` для FOMO: чистая `entryTiming` передаётся ему аргументом из `api`.
  `wallet` всегда даёт `priceUsd` — цену до сделки: конец часа для прошлой сделки — это будущее, а цена
  исполнения включает собственный сдвиг (его считает «тонкий лёд»). Не Cetus — цена исполнения: цены до нет.
- P1: `lp` и `volume` — отдельные функции, `api` кладёт их в `TokenResponse`, в `LiquidityReport` их нет.
