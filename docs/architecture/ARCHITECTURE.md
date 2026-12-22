# Архитектура thinice

> Основа — SPEC §3. Расхождение с кодом разбирает `arch-auditor`. Решения — в `adr/`, здесь только итог.

## Стек

Next.js 16, React 19, TypeScript на Vercel; один Move-пакет `thinice::guard`. Отдельного бэкенда, очередей и
индексатора нет. Версии: `@mysten/sui` 3.2.0 (через `overrides`, ADR-0005), `@mysten/dapp-kit-react` 3.0.6,
`@cetusprotocol/aggregator-sdk` 1.8.3. Хранилище — Redis (ADR-0009). ADR-0003.

## Модули

| Модуль | Назначение | Файлы | Где работает |
| --- | --- | --- | --- |
| `sui` | GraphQL-клиент: повторы, пакеты, симуляция | `lib/sui.ts` | сервер |
| `market` | Cetus Aggregator и GeckoTerminal | `lib/market.ts` | сервер |
| `curve` | кривые `B` и `S`, все формулы SPEC §6 | `lib/curve.ts` | сервер и браузер |
| `rights` | права токена | `lib/rights.ts` | сервер |
| `clusters` | связанные кошельки, крупнейший держатель | `lib/clusters.ts` | сервер |
| `liquidity` | пулы, момент входа | `lib/liquidity.ts` | сервер |
| `simulate` | продаваемость, доказательство очереди | `lib/simulate.ts` | сервер |
| `verdict` | цвет и главная причина | `lib/verdict.ts` | сервер и браузер |
| `wallet` | портфель, диагнозы | `lib/wallet.ts` | сервер |
| `ai` | разбор текста, объяснение, шаблоны | `lib/ai.ts` | сервер |
| `swap` | сборка свопа с guard | `lib/swap.ts` | сервер |
| `guard` | Move-пакет | `move/thinice/` | сеть |
| `api` | маршруты, кэш, лимиты, умная строка, карточка | `app/api/`, `lib/{cache,http,resolve,card}.ts` | сервер |
| `web` | страницы, компоненты, кошелёк, картинка карточки | `app/` кроме `app/api/`, `components/` | браузер и сервер |
| `tools` | `scan`, `check`, скрипт отмены | `tools/` | машина разработчика |

Точные пути — `OWNERS`, описание — `docs/modules/<модуль>.md`. Модулей `market`, `simulate`, `swap`, `api`, `web`,
`tools` в списке файлов SPEC §3 нет: они покрывают разделы, которым там не нашлось места.

## Границы и направления

```
web ──HTTP──> api ──> rights, clusters, liquidity, simulate, wallet, ai, swap, curve, verdict
 │                     │
 │                     └─ получают sui, market аргументом (интерфейсы из src/contracts)
 └──> curve, verdict   только чистые функции
tools ──> любые lib/*
все ──> src/contracts, lib/thresholds.ts
```

- Модуль из `lib/` импортирует только `src/contracts/`, `lib/thresholds.ts` и npm-пакеты. Другой модуль `lib/` — нет.
- Доступ к сети приходит аргументом: `SuiReader`, `Quoter`, `MarketData`. Поэтому тесты идут на фикстурах.
- Связывают модули только `app/api/` и `tools/`.
- `curve` и `verdict` — чистые: без сети, `process.env` и Node API. Их выполняет браузер.
- `web` не импортирует серверные модули, данные — только через маршруты `contracts/api.md`. Исключение —
  `readCard` из `lib/card.ts` на странице `/v/[id]`.
- `guard` не зависит ни от одного DEX (ADR-0008).

## Общие файлы

Меняет только лид, до старта параллельной работы: `src/contracts/` (типы из `contracts/*.md`), `lib/thresholds.ts`
(`contracts/verdict.md#Пороги`), `package.json` и lock-файл, `next.config.ts`, `.env.example`, `app/layout.tsx`.
Все зависимости из `deps.allow` ставятся разом в M0, чтобы ветки не спорили за lock-файл.

Свои: у каждого модуля свой файл или каталог в `lib/`, свой `tests/<модуль>/`; в `app/api/` каждый маршрут —
отдельный файл; в `components/` каждый блок экрана — отдельный каталог. Записанные ответы API — `tests/fixtures/<источник>/`.

## Что идёт параллельно

| Волна | Модули | Ждёт |
| --- | --- | --- |
| 1 | `sui`, `market`, `curve` (на вымышленном пуле), `guard`, проба `swap` | каркас и контракты |
| 2 | `rights`, `clusters`, `liquidity`, `simulate`, `verdict`, `wallet`, `ai` | `sui` и `market`; до них — фикстуры |
| 3 | маршруты `api`, блоки `web` на моках контрактов, `tools` | контракты; живые данные — волна 2 |

`guard`, `curve`, `verdict` и `ai` не ждут никого, кроме контрактов: ими заполняют свободные слоты.

## Потоки данных

### Экран токена

1. `POST /api/resolve`: ввод → тип и цель. Для монеты — переход на `/t/[coinType]`.
2. Параллельно `GET /api/token`, `/api/curve`, `/api/clusters`. Блоки появляются по мере готовности.
3. Браузер считает цифры из кривых (`curve`) и цвет (`verdict`). Ползунок в сеть не ходит.
4. Через 300 мс после остановки — `POST /api/stress`: точные котировки.
5. По кнопке — `POST /api/simulate`: доказательство и номер чекпоинта.

### Защищённый своп

Браузер → `POST /api/swap` → котировка, сборка с guard, симуляция с `checksEnabled: true` → транзакция →
подпись в кошельке → отправка через gRPC → digest. Котировка старше 15 секунд — запросить заново.

### Кошелёк

`GET /api/wallet?address=` → портфель по котировкам, история за 90 дней, диагнозы.

### Карточка

`POST /api/verdict` получает монету и сумму, **сам считает числа**, кладёт снимок в Redis на 90 дней, возвращает
`id`. Страница `/v/[id]` и картинка читают снимок.

### Агенты

`POST /api/v1/check` — тот же расчёт одним ответом.

### Фоновый поиск

`npm run scan` на машине разработчика: 100 пулов → кластеры и потери → отчёт; полный обход держателей демо-токенов → Redis.

## Сервер и браузер

| Сервер | Браузер |
| --- | --- |
| GraphQL, Cetus, GeckoTerminal, Claude API, Redis | формулы кривых, цвет, ползунок |
| все ключи | подпись и отправка через кошелёк (gRPC) |
| числа для карточки и вердикта агентам | граф (SVG и `d3-force`) |

`maxDuration` 60 с — для `/api/clusters` и `/api/wallet` (SPEC §3).

## Переменные окружения

SPEC §3. Только имена, значения — в `.env` и настройках Vercel.

| Имя | Где | Кто читает |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | сервер | `ai` |
| `REDIS_URL`, `REDIS_TOKEN` | сервер | `api`, `tools` |
| `SUI_GRAPHQL_URL` | сервер | `sui` |
| `SUI_GRPC_URL` | сервер (A-14) | `tools` |
| `BLOCKVISION_API_KEY` | сервер, необязательно, P1 | `clusters` |
| `NEXT_PUBLIC_GUARD_PACKAGE_ID` | сервер и браузер | `swap`, `web` |

## Перенастройка verify и CI

Первая задача M0. Сейчас профиль голый: проверки смотрят в `src/`, кода в `lib/`, `app/`, `move/` не видят,
`sui` CLI на машине не установлен. Делает лид: файлы закрыты от воркеров.

- `package.json`: `overrides`, зависимости, `dev`, `start`, `scan`, `check`. npm требует, чтобы прямая зависимость `@mysten/sui` была записана ровно как в `overrides`: `3.2.0`, без `^`.
- `build`: `next build` в CI, `tsc --noEmit` как `fast`.
- `tsconfig.json`: `jsx`, пути `app`, `lib`, `components`, `tools`. Next.js дописывает этот файл при первой сборке — закоммитить результат.
- `eslint.config.js`: пропустить `.next/` и `move/**/build/`. То же — в `.gitignore`.
- `.dependency-cruiser.cjs` и скрипт `arch`: добавить `lib`, `app`, `components`, `tools`; `no-cross-module` — и для `lib/`; новые правила из `INVARIANTS.md`.
- `jscpd` и `knip.json`: те же каталоги, точки входа Next.js.
- `verify.toml`: шаг `move` — `sui move test --path move/thinice`, условие `when = "move/thinice/Move.toml"`; без `sui` локально — `longhaul:skip`, в CI обязателен.
- `verify.toml`, `worker_protected`: добавить `lib/thresholds.ts`, `next.config.ts`.
- `verify.yml`: установка `sui` с закреплённой версией и sha256, как сделано для gitleaks.
- `playwright.config.ts`: `webServer`, проект шириной 375 px. e2e в CI — на записанных ответах, живая сеть — в `npm run check`.

Готово, когда намеренно сломанный импорт, тип, тест и Move-тест красят CI.
