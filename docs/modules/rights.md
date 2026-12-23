# Модуль rights

- Владелец: naezo (см. OWNERS)
- Пути: `lib/rights.ts`, `tests/rights/`
- Контракты: `contracts/rights.md`
- Связанные ADR: ADR-0004, ADR-0018, ADR-0022, ADR-0030
- Для карточки: `read: docs/spec/SPEC.md#5.1, docs/architecture/contracts/sui.md#Контракт, docs/architecture/contracts/common.md#Контракт, docs/spec/ACCEPTANCE.md#AC-1`

## Назначение

Права создателя: может ли он допечатать, заморозить, обновить контракт. Отличает угрозу от безопасной настройки.

## Публичный API

`readRights(sui, coinType)` → данные токена, три `Check`, адрес создателя, пояснения.
`readSupply(sui, coinType)` → выпуск монеты с обёрнутым `TreasuryCap` или `null` (ADR-0022).

## Зависит от

`src/contracts/`, `lib/thresholds.ts`, `@mysten/sui` (утилиты). Сеть — `SuiReader`.

## Заметки для воркера

- Источник — `coinMetadata(coinType)`: `supply`, `supplyState`, `regulatedState`, `allowGlobalPause`, `denyCap`; владелец `TreasuryCap` — `objects(filter: {type})`.
- `UpgradeCap` ищем в `objectChanges` транзакции публикации, потом смотрим текущего владельца.
- Эталон `$LOFI` **[проверено]**: `FIXED`, `UNREGULATED`, `TreasuryCap` заморожен, `UpgradeCap` у создателя → всё зелёное. `UpgradeCap` — пояснение, не предупреждение: он не может изменить выпуск.
- `TreasuryCap` не найден и `supplyState` пуст — `unknown`: он может быть обёрнут. Не `ok`.
- У «обновления контракта» нет статуса `danger`.
- Белый список регулируемых монет (USDC и подобные) ТЗ не перечисляет — A-24.
- Фикстуры: `$LOFI`, USDC, монета с `TreasuryCap` у обычного адреса, монета с обёрнутым `TreasuryCap`.
- Выпуск при обёрнутом `TreasuryCap` ищем по типу поля `Supply<монета>`, а не по списку протоколов (ADR-0022).
