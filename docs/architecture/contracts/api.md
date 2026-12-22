# Контракт: api

Поставщик `api`. Потребители: `web`, внешние агенты. Методы, кэш, p95, `CheckResult` и коды ошибок — SPEC §9.

## Маршруты

| Маршрут | Вход | Ответ | Собирает из |
| --- | --- | --- | --- |
| `POST /api/resolve` | `{ text }` | `ResolveResult` | regexp, `market.search`, `ai.parseInput` |
| `GET /api/token?type=` | – | `{ rights: RightsReport, sellable: Check, liquidity: LiquidityReport }` | rights, simulate, liquidity |
| `GET /api/curve?type=` | – | `Curves & { iceHoldsUsd: number \| null }` | curve |
| `GET /api/clusters?type=` | – | `ClusterReport` с `valueUsd` | clusters, curve |
| `POST /api/stress` | `{ coinType, amountUsd, x: QueueSource }` | `{ returnedUsd, queueUsd, stamp }` | точные котировки |
| `POST /api/simulate` | `{ coinType, amountUsd, x: QueueSource }` | `Proof & { curveUsd, leftUsd }` | simulate |
| `POST /api/swap` | `SwapInput` | `SwapResult` | swap |
| `GET /api/wallet?address=` | – | `WalletReport` | wallet |
| `POST /api/explain` (A-21) | `{ coinType, amountUsd, claims? }` | `Explanation` | ai, расчёт сервера |
| `POST /api/verdict` | `{ coinType, amountUsd, x: QueueSource }` | `{ id }` | полный расчёт |
| `POST /api/v1/check` | `{ coinType, amountUsd }` | `CheckResult` | полный расчёт |

~~~ts
type QueueSource =
  | { source: "cluster"; clusterId?: string }   // без id — крупнейший
  | { source: "holder" }
  | { source: "preset"; supplyPct: 0.2 | 0.5 | 1 };

type ResolveResult =
  | { kind: "token"; coinType: string; amountUsd: number }
  | { kind: "choose"; options: TokenHit[]; amountUsd: number }        // до 5
  | { kind: "wallet"; address: string }
  | { kind: "post"; coinType: string | null; amountUsd: number; claims: ParsedInput["claims"]; truncated: boolean }
  | { kind: "paste_text" }                                             // ссылка на X
  | { kind: "unclear" };
~~~

## Карточка

~~~ts
interface CardSnapshot {              // SPEC §11.3
  id: string; coinType: string; symbol: string; amountUsd: number;
  verdict: Verdict; iceHoldsUsd: number | null; returnedUsd: number; queueUsd: number | null;
  checkpoint: number; createdAt: string;
}
~~~

`web` читает снимок функцией `readCard(id): Promise<CardSnapshot | null>` из `lib/card.ts` — единственный серверный
импорт, разрешённый страницам `/v/[id]`.

## Общие правила

- Вход — `zod`, иначе `INVALID_INPUT`. Лимит на IP — `RATE_LIMITED`. Числа в запросах, кроме `amountUsd` и
  параметров свопа, не принимаем.
- Отказ одного источника не роняет ответ: его часть — `unknown`.
- `checkpoint` и `generatedAt` — в каждом ответе с цифрами.

## Ключи Redis

| Ключ | Что | Срок |
| --- | --- | --- |
| `cache:<маршрут>:<вход>` | ответ маршрута | SPEC §9 |
| `rate:<вид>:<ip>` | счётчик, вид — `check` или `ai` | 60 с |
| `card:<id>` | `CardSnapshot` | 90 дней |
| `holders:<coinType>` | полный обход из `npm run scan` | до следующего прогона |
