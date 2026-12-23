# Модуль swap

- Владелец: naezo (см. OWNERS)
- Пути: `lib/swap.ts`, `lib/swap/`, `tests/swap/`
- Контракты: `contracts/swap.md`
- Связанные ADR: ADR-0005, ADR-0008, ADR-0014, ADR-0030
- Для карточки: `read: docs/spec/SPEC.md#7.2, docs/spec/SPEC.md#7.3, docs/architecture/contracts/guard.md#Контракт, docs/architecture/contracts/market.md#Контракт, docs/spec/ACCEPTANCE.md#AC-17`

## Назначение

Сборка защищённого свопа: маршрут, вызовы guard, симуляция перед подписью.

## Публичный API

`buildSwap({ sui, quoter, aggregator, guardPackageId }, input)` → сериализованная транзакция и минимум на выходе либо причина отказа.

## Зависит от

`src/contracts/`, `lib/thresholds.ts`, `@cetusprotocol/aggregator-sdk`, `@mysten/sui`. Сеть — `SuiReader`, `Quoter`. Клиент агрегатора и `guardPackageId` — аргументами, `NEXT_PUBLIC_GUARD_PACKAGE_ID` читают `api` и `tools`.

## Заметки для воркера

- **Первая задача проекта** — проба: `routerSwap` собирает транзакцию с `overrides`, одноразовый ключ её подписывает **[не проверено]**, A-1.
- Только V3 (`findRouters`). V4 возвращает готовую транзакцию, guard не вставить.
- Порядок: `open` → `check_fee` на каждый пул → `routerSwap` → `close` → перевод. `pools` в `open` — число пулов маршрута.
- Функция комиссии у каждого DEX своя, у Turbos `u32` — привести к `u64`. Единицы сверены только у Cetus (A-4): остальные DEX исключать, пока не сверены.
- Симуляция с `checksEnabled: true` от адреса пользователя. Не прошла — `ok: false`, подпись не запрашивать.
- Котировка старше 15 секунд — собрать заново.
- По умолчанию 1% проскальзывание, 1% потолок комиссии, 60 секунд. Своей комиссии нет.
