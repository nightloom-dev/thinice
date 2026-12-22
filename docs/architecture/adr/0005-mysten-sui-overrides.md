# ADR-0005: Одна версия @mysten/sui через overrides

- Статус: accepted
- Дата: 2026-12-22
- Машина/автор: naezo, решение принято в ТЗ (SPEC §3)

## Контекст

`@cetusprotocol/aggregator-sdk` 1.8.3 жёстко требует `@mysten/sui` 3.1.2, `@mysten/dapp-kit-react` 3.0.6 —
`^3.2.0`. Две копии пакета дают несовместимые классы `Transaction`.

## Варианты

1. Две копии — своп, собранный агрегатором, не примет кошелёк.
2. Старый `@mysten/dapp-kit` — требует `@mysten/sui` 2.x, не ставить.
3. `overrides` на 3.2.0.

## Решение

- В `package.json`: `"overrides": {"@mysten/sui": "3.2.0"}`. Прямая зависимость — тоже ровно `3.2.0`, иначе npm
  откажет в установке.
- `@mysten/dapp-kit-react` 3.0.6 и `@cetusprotocol/aggregator-sdk` 1.8.3 — точные версии, без `^`.
- В первый день проверяем, что своп собирается и подписывается **[не проверено]**.

## Последствия

- Инварианты: INV-11.
- Зависимости: `@mysten/sui`, `@mysten/dapp-kit-react`, `@cetusprotocol/aggregator-sdk`.
- Плана Б в ТЗ нет. Не собралось — `decision` и `to:human` в тот же день (ASSUMPTIONS A-1).
- Обновление любого из трёх пакетов — новый ADR.
- Затронуты: `swap`, `market`, `web`, `sui`.
