# Контракт: rights

Поставщик `rights`. Потребители: `api`, `verdict` (через `Check`). SPEC §5.1.

~~~ts
interface TokenInfo { coinType: string; name: string; symbol: string;
                      decimals: number | null;     // null — метаданные не прочитались (ADR-0018)
                      iconUrl: string | null; supply: string | null }
interface RightsReport {
  token: TokenInfo;
  checks: [mint: Check, freeze: Check, upgrade: Check];
  creator: string | null;      // отправитель публикации; нужен clusters
  notes: string[];             // пояснения без статуса: «UpgradeCap не может изменить выпуск»
  stamp: Stamp;                // с checkpoint: права читаем из сети
}
function readRights(sui: SuiReader, coinType: string): Promise<RightsReport | null>;  // null — монеты нет
function readSupply(sui: SuiReader, coinType: string): Promise<string | null>;        // null — не нашли (ADR-0022)
~~~

Таблица статусов — SPEC §5.1. `name`, `symbol`, `iconUrl` — недоверенный ввод (INV-16).

`token.supply` — `coinMetadata.supply`, а если там `null` — `readSupply` (ADR-0022); `null` — выпуск не нашли. Кто читает
`coinMetadata` сам, зовёт `readSupply`, только когда там `null`. Отказ источника в `readSupply` — `UPSTREAM_UNAVAILABLE`.
