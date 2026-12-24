# Модуль liquidity

- Владелец: naezo (см. OWNERS)
- Пути: `lib/liquidity.ts`, `tests/liquidity/`
- Контракты: `contracts/liquidity.md`
- Связанные ADR: ADR-0006, ADR-0010, ADR-0013, ADR-0019, ADR-0020, ADR-0027 (`candles`), ADR-0030
- Для карточки: `read: docs/spec/SPEC.md#5.5, docs/spec/SPEC.md#5.6, docs/architecture/contracts/market.md#Контракт, docs/architecture/contracts/verdict.md#Пороги, docs/architecture/contracts/common.md#Контракт`

## Назначение

Пулы токена и момент входа: где торгуется, какая комиссия, не на пике ли цена.

## Публичный API

`readLiquidity(market, coinType, sui?)` → таблица пулов, главный и первый пул, проверка комиссии, момент входа и `candles` — те же часовые свечи для графика; источник отказал — поля нет. `entryTiming(candles, at, priceUsd?)` — чистая, её же использует `wallet`.

`volumeQuality(trades)` → проверка `volume` по сделкам главного пула; `lpConcentration(sui, pool)` → проверка `lp` по пулу Cetus (ADR-0010); живые ответы — `tests/fixtures/sui/lp/`.

## Зависит от

`src/contracts/`, `lib/thresholds.ts`. Сеть — `MarketData`; даты пулов и позиции LP — `SuiReader`.

## Заметки для воркера

- Рабочую глубину считает `curve` (`depthUsd`), здесь только заявленный TVL. Смысл блока — показать их рядом.
- Главный пул — с наибольшим min(TVL, оборот за 24 ч), при равенстве — с большим TVL; правило то же, что в `wallet`
  (ADR-0019). Самый крупный пул бывает без сделок (NAVX): свечей у него нет.
- Свечи часовые, из главного пула. `warn`, если цена в верхних 3% диапазона 24ч **и** рост за 4ч от 25%: нужны оба условия.
- Первый пул — самый старый. С `sui` дата — первая транзакция пула в сети (ADR-0020), иначе `pool_created_at`. Хоть у одного
  пула даты нет — `firstPool` равен `null` (ADR-0013).
- Свечей мало (токену меньше суток) — `unknown` с причиной.
- Концентрация LP: у 69.8% ликвидности LOFI/SUI владелец обёрнут **[проверено]**: статус `unknown`, не `danger`.
