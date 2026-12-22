# Контракт: общие типы

Источник: SPEC §1.5, §9, §12, §13.

## Типы

~~~ts
type Status = "ok" | "warn" | "danger" | "unknown";           // SPEC §9

interface Check {                                              // SPEC §9, CheckResult.checks
  id: CheckId; status: Status; title: string; detail: string; source: string;
}

interface Stamp { source: string; at: string; checkpoint?: number }  // §12: у каждой цифры источник и время

type ErrorCode = "INVALID_INPUT" | "TOKEN_NOT_FOUND" | "NO_MARKET" | "RATE_LIMITED" | "UPSTREAM_UNAVAILABLE";
interface ApiError { error: { code: ErrorCode; message: string } }   // SPEC §9
~~~

`unknown` всегда с причиной в `detail`. Сбой источника — `unknown`, а не `ok` и не исключение наружу.

## Идентификаторы проверок

| `CheckId` | Раздел | Модуль | Влияет на цвет |
| --- | --- | --- | --- |
| `mint`, `freeze`, `upgrade` | SPEC §5.1 | rights | да, «права» |
| `sellable` | SPEC §5.2 | simulate | да |
| `clusters` | SPEC §5.3 | clusters | да (`unknown` — A-17) |
| `entry` | SPEC §5.6 | liquidity | да, вход на пике |
| `pool_fee` | SPEC §5.5 | liquidity | нет |
| `lp`, `volume` | SPEC §5.5, P1 | liquidity | нет |

## Единицы

- Сырые суммы в минимальных единицах монеты: `bigint` в коде, десятичная строка в JSON. `u64` в `number` не влезает.
- Кривые, доллары и проценты: `number`; токены в кривых — целые монеты, с учётом `decimals`.
- Проценты — `4.5`, не `0.045`. Имя поля кончается на `Pct`, доллары — на `Usd`.
- Комиссии guard — миллионные доли (`ppm`): `2500` = 0.25% (SPEC §7.3).
- Время — ISO-8601 в UTC.
