# Модуль api

- Владелец: artem (см. OWNERS)
- Пути: `app/api/`, `lib/cache.ts`, `lib/http.ts`, `lib/resolve.ts`, `lib/card.ts`, `tests/api/`
- Контракты: `contracts/api.md`
- Связанные ADR: ADR-0003, ADR-0009, ADR-0010, ADR-0011, ADR-0012, ADR-0014, ADR-0015, ADR-0016, ADR-0017, ADR-0018, ADR-0020, ADR-0021, ADR-0022, ADR-0023, ADR-0024, ADR-0025, ADR-0026, ADR-0027, ADR-0028, ADR-0029, ADR-0030, ADR-0032, ADR-0033, ADR-0034, ADR-0035
- Для карточки: `read: docs/spec/SPEC.md#9. API, docs/spec/SPEC.md#4. Умная строка, docs/spec/SPEC.md#13. Нефункциональные, docs/architecture/contracts/common.md#Контракт` и контракт собираемого модуля

## Назначение

Маршруты: собирают модули вместе, проверяют вход, кэшируют, ограничивают. Здесь же умная строка и снимок карточки.

## Публичный API

Маршруты из `contracts/api.md`; `readCard(id)` для страницы карточки (`lib/card.ts`).

Внутри модуля: `fullCalc` из `app/api/full.ts` — token, clusters, curve и `decide()` для `explain`, `verdict`, `check`; `route(schema, handler)` из `lib/http.ts` — проверка входа, лимит, ошибки; `cached` и `peek` из `lib/cache.ts`; клиенты сети — `app/api/clients.ts`; точные котировки входа, продажи и очереди — `app/api/quote.ts`; выпуск монеты для `curve`, `stress`, `simulate` — `app/api/supply.ts` (ADR-0022).

## Зависит от

Все модули `lib/`, `src/contracts/`, `components/safe.ts` и `components/snapshot/image.tsx` (других импортов из `components/` нет, ADR-0033), `zod`, `@upstash/redis`; `@mysten/sui`, `@cetusprotocol/aggregator-sdk`, `@anthropic-ai/sdk` — здесь создаются клиенты для модулей (ADR-0014). Env: все серверные, таблица — в `ARCHITECTURE.md`.

## Заметки для воркера

- Один маршрут — один каталог и одна задача: `route.ts` создаёт клиентов, `handler.ts` — схема входа и логика, тест зовёт её с поддельными клиентами. Общее (`cache`, `http`) — первой задачей.
- `/api/v1/check` ждёт кластеры до `CHECK_CLUSTERS_BUDGET_MS`, потом отдаёт предварительный вердикт; `after()` доводит поиск до кэша.
- Несколько человек открыли один токен — один расчёт на всех.
- Источник отказал — его часть ответа `unknown`, остальное отдаём. Лимит API исчерпан — кэш с пометкой времени.
- Неполный отчёт кошелька или сделки живёт в кэше 30 с (`WALLET_PARTIAL_CACHE_TTL_SEC`); у кошелька пересчёт, который только хуже прошлого, прошлый не затирает (`fuller`).
- Лимит на IP: 30 проверок и 10 AI-запросов в минуту.
- `maxDuration` 60 с у `clusters`, `wallet`, `wallet/card`, `explain`, `simulate`, `verdict`, `trade`, `v1/check` и `mcp`.
- Умная строка: сначала регулярные выражения, AI — только для свободного текста. Ссылка на X — просим вставить текст. Digest — цель `trade`, экран `/w/tx/[digest]`.
- AI не ответил: монета по единственному `$тикеру`, сумма по единственной `$`-сумме; без `post` и обещаний, в кэш не идёт.
- Тикер не уникален: сами выбираем, только если ликвидность в 10 раз больше второй, иначе до 5 вариантов.
- Карточка: числа считает сервер, из запроса берём только монету и сумму; очередь — по крупнейшей связанной группе (ADR-0025).
- Маршрута для объяснения в SPEC §9 нет — `POST /api/explain`, A-21.
- P95 — SPEC §9. Главная цифра на экране — не позже 5 секунд.
