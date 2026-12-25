# Модуль market

- Владелец: naezo (см. OWNERS)
- Пути: `lib/market.ts`, `lib/market/`, `tests/market/`
- Контракты: `contracts/market.md`
- Связанные ADR: ADR-0005, ADR-0006, ADR-0010 (`TradeFeed`), ADR-0013, ADR-0027 (`Candle.volumeUsd`), ADR-0032 (оборот в `priceUsd`)
- Для карточки: `read: docs/spec/SPEC.md#6.1, docs/spec/SPEC.md#5.5, docs/spec/SPEC.md#5.6, docs/spec/SPEC.md#7.2, docs/spec/SPEC.md#13. Нефункциональные`

## Назначение

Внешний рынок: котировки и маршруты Cetus Aggregator, пулы, свечи и поиск GeckoTerminal. Прячет их форматы от остальных.

## Публичный API

`createQuoter({ client, … })` → `Quoter`, `createMarketData({ baseUrl, demoKey? })` → `MarketData & TradeFeed`; gRPC-клиент, адрес и ключ передаёт `api` или `tools`. Вход: монеты и суммы. Выход: котировка или `null`, пулы, часовые свечи, сделки пула за 24 часа, варианты по тикеру, цена и суточный оборот монет.

## Зависит от

`src/contracts/`, `lib/thresholds.ts`, `@cetusprotocol/aggregator-sdk`, `@mysten/sui` (утилиты).

## Заметки для воркера

- `CETUS_TIDE` исключаем из маршрутов всегда: похоже, это подписанные котировки маркетмейкера **[не проверено]**.
- Метод — `findRouters` (V3). V4 возвращает готовую транзакцию, она не подходит `swap`.
- Лимиты Cetus API и GeckoTerminal не подтверждены. На `429` — повтор с паузой до 2 раз, потом исключение.
- 12 котировок при 6 параллельных — 2.0 с **[проверено]**. Больше 6 одновременно не запускать.
- «Нет маршрута» и «API не ответил» — разные ответы: первое красное, второе `unknown`.
- Из монеты в неё же (USDC → USDC) — та же сумма без запроса, `router: null`.
- Поиск по тикеру и цены через GeckoTerminal — допущения A-22 и A-23, сначала живая проба.
- Символы и названия пулов — недоверенный текст, передаём как есть, не вставляем в разметку и промпты.
