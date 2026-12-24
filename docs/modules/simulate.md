# Модуль simulate

- Владелец: naezo (см. OWNERS)
- Пути: `lib/simulate.ts`, `lib/simulate/`, `tests/simulate/`
- Контракты: `contracts/simulate.md`
- Связанные ADR: ADR-0004, ADR-0006, ADR-0014, ADR-0017, ADR-0030
- Для карточки: `read: docs/spec/SPEC.md#1.2, docs/spec/SPEC.md#5.2, docs/spec/SPEC.md#6.4, docs/architecture/contracts/sui.md#Контракт, docs/architecture/contracts/market.md#Контракт, docs/spec/ACCEPTANCE.md#AC-12, docs/architecture/contracts/common.md#Контракт`

## Назначение

Доказательства на состоянии сети: можно ли продать токен и что останется, если кластер продаст первым.

## Публичный API

`checkSellable` → `Check`. `proveQueue` → остаток в SUI, он же по кривой того же пула (`curveSui`), и номер чекпоинта.

## Зависит от

`src/contracts/`, `lib/thresholds.ts`, `@mysten/sui`, `@cetusprotocol/aggregator-sdk` (типы). Сеть — `SuiReader`, маршруты — `Quoter`, сборка пробы — `AggregatorClient` (аргументом).

## Заметки для воркера

- Три шага: покупка на SUI из `GasCoin`, продажа реальных монет кластера, продажа всего купленного. Каждый: `flash_swap` → `repay_flash_swap`, сумма последнего — из результата первого. Итог — `outputs.returnValues`.
- Версию пакета DEX брать через `packageVersions(last: 1)`: старые версии пул отклоняет.
- Продавать не больше, чем есть в выбранных монетах, иначе `Insufficient coin balance`.
- Сборщик на DEX — файл в `lib/simulate/` и строка в `DEXES` (`queue.ts`); есть Cetus, Turbos, Bluefin и Momentum (общий каркас всех, кроме Turbos, — `balance.ts`).
- Turbos: купленное из PTB в котировки кривой не передать, поэтому перед основной симуляцией идёт пробная (одна покупка); основная сверяет число.
- Продаваемость: проба — 1 SUI туда и обратно маршрутом агрегатора (ADR-0014). Успех — `ok`; отказ сети — `danger` с текстом ошибки; нет маршрута — `danger`; сбой API или сборки — `unknown`; сам SUI — `ok` без запросов. `danger` ставит только вторая проба подряд с новыми котировками, первый отказ — в логе сервера.
- Опорные значения, пул Cetus LOFI/SUI, впереди 1.5M LOFI **[проверено]**: 500 SUI → 170.722, 2,000 SUI → 669.082. Рынок ушёл, для теста нужна своя запись.
- Результат сравнивать с кривой того же пула, порог 0.5%.
