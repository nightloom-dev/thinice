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
| `liquidity` | пулы, момент входа, концентрация LP, качество объёма | `lib/liquidity.ts` | сервер |
| `simulate` | продаваемость, доказательство очереди | `lib/simulate.ts` | сервер |
| `verdict` | цвет и главная причина | `lib/verdict.ts` | сервер и браузер |
| `wallet` | портфель, диагнозы, разбор одной сделки | `lib/wallet.ts` | сервер |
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
- Доступ к сети приходит аргументом: `SuiReader`, `Quoter`, `MarketData`, клиенты SDK `AggregatorClient` и `Anthropic`
  (ADR-0014). Поэтому тесты идут на фикстурах. Создают их только `app/api/` и `tools/`.
- `sui` и `market` — сами обёртки над сетью: `createSuiReader` и `createQuoter` создают внутри себя клиент GraphQL и
  клиент агрегатора, адрес, ключ и gRPC-клиент получают аргументом.
- `process.env` читают только `app/api/`, `tools/` и `lib/cache.ts` (Redis), остальные модули получают значения аргументом.
- Связывают модули только `app/api/` и `tools/`. Они, `components/` и файлы `api` в `lib/` берут модуль через
  `lib/<имя>.ts`, не из `lib/<имя>/` (ADR-0026, INV-21).
- `curve` и `verdict` — чистые: без сети, `process.env` и Node API. Их выполняет браузер.
- `web` не импортирует серверные модули, данные — только через маршруты `contracts/api.md`. Исключение —
  `readCard` из `lib/card.ts` на странице `/v/[id]`. Для отправки свопа `components/swap/` создаёт свой gRPC-клиент
  с постоянным адресом mainnet (A-14).
- `app/api/` из `components/` берёт два файла: `components/safe.ts` (чистые функции «безопасной суммы нет», одни на экран
  и на `/api/explain`) и `components/snapshot/image.tsx` (рисунок картинки для `/api/wallet/card`, ADR-0033).
- `guard` не зависит ни от одного DEX (ADR-0008).

## Общие файлы

Меняет только лид, до старта параллельной работы: `src/contracts/` (типы из `contracts/*.md`, адреса сети — `network.ts`), `lib/thresholds.ts`
(`contracts/verdict.md#Пороги`), `package.json` и lock-файл, `next.config.ts`, `.env.example`, `app/layout.tsx`.
Все зависимости из `deps.allow` ставятся разом в M0, чтобы ветки не спорили за lock-файл.

Свои: у каждого модуля свой файл или каталог в `lib/`, свой `tests/<модуль>/`; в `app/api/` каждый маршрут —
отдельный каталог: `route.ts` создаёт клиентов, `handler.ts` — схема входа и логика, её проверяют тесты (у `resolve`
логика в `lib/resolve.ts`); общие клиенты — `app/api/clients.ts`. В `components/` каждый блок экрана — отдельный
каталог. Записанные ответы API — `tests/fixtures/<источник>/`.

## Что идёт параллельно

| Волна | Модули | Ждёт |
| --- | --- | --- |
| 1 | `sui`, `market`, `curve` (на вымышленном пуле), `guard`, проба `swap` | каркас и контракты |
| 2 | `rights`, `clusters`, `liquidity`, `simulate`, `verdict`, `wallet`, `ai` | `sui` и `market`; до них — фикстуры |
| 3 | маршруты `api`, блоки `web` на моках контрактов, `tools` | контракты; живые данные — волна 2 |

`guard`, `curve`, `verdict` и `ai` не ждут никого, кроме контрактов: ими заполняют свободные слоты.

## Потоки данных

### Экран токена

Структура экранов — ADR-0031 и `docs/design/DESIGN.md`. Пример на старте считается по записи
`components/demo/snapshot.json`, без сети.

1. `POST /api/resolve`: ввод → тип и цель. Для монеты — переход на `/t/[coinType]`. Подходит несколько монет — `choose`:
   варианты, источник и время, обещания из поста (ADR-0016).
2. Параллельно `GET /api/token`, `/api/curve`, `/api/clusters`. Блоки появляются по мере готовности.
   Источник отказал — `/api/token` отдаёт прошлую часть из кэша с её временем, нет её — `unknown` (SPEC §13).
   `/api/clusters` сам берёт у `rights` выпуск и создателя, у `liquidity` — первый пул по датам из сети (ADR-0020).
   Сетка `/api/curve` вмещает всех продавцов из кэша кластеров — группы и держателя вне их, но не меньше 1% выпуска
   (ADR-0027).
3. Браузер считает по кривым (`curve`) четыре исхода и цены графика (`priceDropPct`, `priceRisePct`, `priceBands`);
   свечи слева — из `/api/token`. Ползунок в сеть не ходит. Цвет (`verdict`) от выбранного исхода не зависит: очередь
   в нём — только крупнейшая `linked` (A-25, ADR-0027). Стоимость группы — `sell` по кривой. Кластеры пришли позже, и
   сумма продавцов не влезла в сетку — один повторный `/api/curve` (ADR-0015). Режим «Holding» (монеты уже на руках) —
   только кривые (A-46).
4. Через 300 мс после остановки — `POST /api/stress`: точные котировки для выбранного исхода и для вердикта. У «All big sellers
   sell first» котировки нет, сумма с кривой подписана `estimate` (A-44). Кластер и держателя берёт из кэша
   `/api/clusters`; группа без id — крупнейшая `linked` (ADR-0023).
5. По кнопке — `POST /api/simulate`: доказательство, остаток по кривой того же пула рядом (ADR-0017) и номер чекпоинта.
6. `POST /api/explain`: текст по готовым числам, статусы обещаний — из проверок (ADR-0012); рядом уровень и время цен,
   по которым он написан (ADR-0029).

### Защищённый своп

Браузер → `POST /api/swap` → котировка, сборка с guard, симуляция с `checksEnabled: true` → транзакция →
подпись в кошельке → отправка через gRPC → digest. Котировка старше 15 секунд — запросить заново.

### Кошелёк

`GET /api/wallet?address=` → портфель по котировкам, история за 90 дней, диагнозы. Разбор одной сделки —
`GET /api/trade?digest=` и экран `/w/tx/[digest]` (ADR-0010); что проверить не удалось — в `unchecked` (ADR-0028).

### Карточка

`POST /api/verdict` получает монету и сумму, **сам считает числа** (`fullCalc`), кладёт снимок в Redis на 90 дней,
возвращает `id`. Очередь — по крупнейшей `linked` (ADR-0025), время цен — `pricesAt` (ADR-0023). Страница `/v/[id]` и
картинка читают снимок.

### Агенты

`POST /api/v1/check` — тот же расчёт одним ответом: `fullCalc` из `app/api/full.ts`, он же даёт числа для карточки и
`/api/explain`. Считает он по кривым, а экран после остановки ползунка — по точным котировкам `/api/stress`: числа
могут немного отличаться. Кластеры ждём до `CHECK_CLUSTERS_BUDGET_MS`; не успели — вердикт предварительный (A-27), поиск
доходит до кэша после ответа (`after()`). Время цен — `pricesAt` (ADR-0029). `/api/mcp` вызывает ту же функцию (ADR-0011).
Страница `/agents` показывает оба адреса и по кнопке шлёт настоящий запрос.

### Фоновый поиск

`npm run scan` на машине разработчика: 100 пулов → кластеры и потери → таблица и `.longhaul/tmp/scan.json`; с
`REDIS_URL` отчёты идут и в кэш `/api/clusters`. Полный обход держателей одной монеты (SPEC §5.4) —
`npm run scan -- --holders <coinType>`: результат в ключе `holders:<coinType>`, `/api/clusters` берёт оттуда крупнейшего
держателя; ключа нет — крупнейший среди найденных кошельков (ADR-0024).

## Сервер и браузер

| Сервер | Браузер |
| --- | --- |
| GraphQL, Cetus, GeckoTerminal, Claude API, Redis | формулы кривых, цвет, ползунок |
| все ключи | подпись и отправка через кошелёк (gRPC) |
| числа для карточки и вердикта агентам | карта кошельков (SVG) |

`maxDuration` 60 с — у `/api/clusters`, `/api/wallet` (SPEC §3), `/api/trade` (читает историю, как кошелёк) и маршрутов,
которые ждут кластеры: `explain`, `simulate`, `verdict`, `v1/check`, `mcp` (ADR-0003).

## Переменные окружения

SPEC §3. Только имена, значения — в `.env` и настройках Vercel. В модуль значение приходит аргументом.

| Имя | Где | Кто читает → куда передаёт |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | сервер | `api` → `ai` |
| `REDIS_URL`, `REDIS_TOKEN` | сервер | `api`, `tools` |
| `SUI_GRAPHQL_URL` | сервер | `api`, `tools` → `sui` |
| `SUI_GRPC_URL` | сервер (A-14) | `api`, `tools` → `market`, `AggregatorClient` |
| `COINGECKO_API_KEY` | сервер, необязательно | `api`, `tools` → `market` |
| `BLOCKVISION_API_KEY` | сервер, необязательно, P1 | `api` → `clusters` |
| `NEXT_PUBLIC_GUARD_PACKAGE_ID` | сервер; браузер пока не читает | `api`, `tools` → `swap` |

## Проверки и запуск

- `scripts/verify --fast` локально, полный — в CI: сборка Next.js, e2e и шаг `move` (`sui move test`). Без `sui` на
  машине шаг `move` пропускается, в CI он обязателен; версия `sui` и её sha256 закреплены в `verify.yml`.
- `tools/` запускает сам Node 24 без сборщика: `node tools/check.ts`. Поэтому относительный импорт значения в `lib/` и
  `tools/` пишется с расширением: `./graphql.ts`. `import type` можно без него. Проверка — `tests/arch/imports.test.ts`.
- Сеть в тестах не трогаем: ответы записаны в `tests/fixtures/<источник>/`. Живая сеть — `npm run check`.
- Конфиги, `package.json`, `lib/thresholds.ts` и `app/layout.tsx` меняет лид: у воркера они закрыты.
