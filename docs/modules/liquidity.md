# Модуль liquidity

- Владелец: naezo (см. OWNERS)
- Пути: `lib/liquidity.ts`, `tests/liquidity/`
- Контракты: `contracts/liquidity.md`
- Связанные ADR: ADR-0006
- Для карточки: `read: docs/spec/SPEC.md#5.5, docs/spec/SPEC.md#5.6, docs/architecture/contracts/market.md#Контракт, docs/architecture/contracts/verdict.md#Пороги, docs/architecture/contracts/common.md#Контракт`

## Назначение

Пулы токена и момент входа: где торгуется, какая комиссия, не на пике ли цена.

## Публичный API

`readLiquidity(market, coinType)` → таблица пулов, главный и первый пул, проверка комиссии, момент входа. `entryTiming` — чистая, её же использует `wallet`.

## Зависит от

`src/contracts/`, `lib/thresholds.ts`. Сеть — `MarketData`.

## Заметки для воркера

- Рабочую глубину считает `curve` (`depthUsd`), здесь только заявленный TVL. Смысл блока — показать их рядом.
- Свечи часовые, из главного пула. `warn`, если цена в верхних 3% диапазона 24ч **и** рост за 4ч от 25%: нужны оба условия.
- Первый пул — самый старый по `pool_created_at`.
- Свечей мало (токену меньше суток) — `unknown` с причиной.
- P1, не делать в P0: концентрация LP и качество объёма. У 69.8% ликвидности LOFI/SUI владелец обёрнут **[проверено]**: статус `unknown`, не `danger`.
