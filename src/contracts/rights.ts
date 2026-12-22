// Контракт rights: docs/architecture/contracts/rights.md. Меняет только лид.
import type { Check, Stamp } from "./common";

export interface TokenInfo { coinType: string; name: string; symbol: string;
                      decimals: number | null;     // null — метаданные не прочитались (ADR-0018)
                      iconUrl: string | null; supply: string | null }
export interface RightsReport {
  token: TokenInfo;
  checks: [mint: Check, freeze: Check, upgrade: Check];
  creator: string | null;      // отправитель публикации; нужен clusters
  notes: string[];             // пояснения без статуса: «UpgradeCap не может изменить выпуск»
  stamp: Stamp;                // с checkpoint: права читаем из сети
}
