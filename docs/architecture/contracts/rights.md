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
~~~

Таблица статусов — SPEC §5.1. `name`, `symbol`, `iconUrl` — недоверенный ввод (INV-16).
