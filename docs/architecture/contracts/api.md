# Контракт: api

Поставщик `api`. Потребители: `web`, внешние агенты. Методы, кэш, p95, `CheckResult` и коды ошибок — SPEC §9.

## Маршруты

| Маршрут | Вход | Ответ | Собирает из |
| --- | --- | --- | --- |
| `POST /api/resolve` | `{ text }` | `ResolveResult` | regexp, `market.search`, `ai.parseInput` |
| `GET /api/token?type=` | – | `TokenResponse` | rights, simulate, liquidity |
| `GET /api/curve?type=` | – | `CurveResponse` | curve |
| `GET /api/clusters?type=` | – | `ClusterReport`, `valueUsd` — `null` (ADR-0015) | clusters, liquidity, rights, `holders:` |
| `POST /api/stress` | `{ coinType, amountUsd, x: QueueSource }` | `StressResponse` | точные котировки |
| `POST /api/simulate` | `{ coinType, amountUsd, x: QueueSource }` | `SimulateResponse` | simulate |
| `POST /api/swap` | `SwapInput` | `SwapResult` | swap |
| `GET /api/wallet?address=` | – | `WalletReport` | wallet |
| `GET /api/wallet/card?address=&hide=1` (ADR-0033) | – | PNG 1200×675 и заголовок `x-card-text: text=<текст поста в кодировке URL>`; `hide=1` — без адреса и там, и там; продавать нечего — `NO_MARKET` | wallet |
| `GET /api/trade?digest=` (P1, ADR-0010) | – | `TradeReport` | wallet |
| `POST /api/explain` (A-21) | `{ coinType, amountUsd, claims? }` | `ExplainResponse` | ai, расчёт сервера |
| `POST /api/verdict` | `{ coinType, amountUsd }` | `{ id }` | полный расчёт |
| `POST /api/v1/check` | `{ coinType, amountUsd }` | `CheckResult` | полный расчёт |
| `/api/mcp` (P1, ADR-0011) | инструмент `check_token` | `CheckResult` | полный расчёт |

~~~ts
type QueueSource =
  | { source: "cluster"; clusterId?: string }   // без id — крупнейший linked (ADR-0023)
  | { source: "holder" }
  | { source: "preset"; supplyPct: 0.2 | 0.5 | 1 };

type ResolveResult =
  | { kind: "token"; coinType: string; amountUsd: number }
  | { kind: "choose"; options: TokenHit[]; amountUsd: number; stamp: Stamp;   // до 5
      claims?: ParsedInput["claims"]; truncated?: boolean }            // только из поста, ADR-0016
  | { kind: "wallet"; address: string }
  | { kind: "trade"; digest: string }                                  // P1, ADR-0010; в P0 не отдаём
  | { kind: "post"; coinType: string | null; amountUsd: number; claims: ParsedInput["claims"]; truncated: boolean }
  | { kind: "paste_text" }                                             // ссылка на X
  | { kind: "unclear" };

interface TokenResponse {
  rights: RightsReport; sellable: Check; liquidity: LiquidityReport;
  lp?: Check; volume?: Check;                                          // P1, ADR-0010
}
type CurveResponse = Curves & { iceHoldsUsd: number | null };
interface StressResponse { returnedUsd: number | null; queueUsd: number | null; stamp: Stamp }
type SimulateResponse = Proof & { curveUsd: number | null; leftUsd: number | null };
  // curveUsd — из curveSui, leftUsd — из leftSui, курс один: amountUsd / buyMist; null при ok: false (ADR-0017)
type ExplainResponse = Explanation & {
  level: Verdict["level"];             // вердикт, по которому написан текст: у экрана он может быть другим
  pricesAt: string | null };           // stamp.at кривой; null — кривой не было (ADR-0029)
~~~

## Карточка

~~~ts
interface CardSnapshot {              // SPEC §11.3
  id: string; coinType: string; symbol: string; amountUsd: number;
  verdict: Verdict; iceHoldsUsd: number | null; returnedUsd: number;
  queueUsd: number | null;            // первой выходит крупнейшая linked; нет её — null (ADR-0025)
  safe?: "none" | "unknown";          // безопасной суммы нет | не проверено; нет поля — верно iceHoldsUsd (ADR-0035)
  checkpoint: number; createdAt: string;
  pricesAt: string;                   // stamp.at кривой: из кэша она бывает старше карточки (ADR-0023)
}
~~~

`web` читает снимок функцией `readCard(id): Promise<CardSnapshot | null>` из `lib/card.ts` — единственный серверный
импорт, разрешённый страницам `/v/[id]`.

## Общие правила

- Вход — `zod`, иначе `INVALID_INPUT`. Лимит на IP — `RATE_LIMITED`; запросы внутри экрана считаются
  отдельно от проверок (ADR-0036). Числа в запросах, кроме `amountUsd` и параметров свопа, не принимаем.
- Отказ одного источника не роняет ответ: его часть — `unknown`.
- В каждом ответе с цифрами есть `stamp`, кроме `CheckResult`, `ExplainResponse` и `CardSnapshot`: у них `pricesAt` — время
  кривой (ADR-0023, ADR-0029), и `SimulateResponse`: он не кэшируется, момент задаёт `checkpoint` (ADR-0024). Откуда пришёл пост, в
  `/api/explain` не передаём. `checkpoint` — только там, где читали сеть: у `CheckResult` и `CardSnapshot` он из запроса
  прав или симуляции.
- `CheckResult.queue = null` — впереди никого не нашли; при `clusters` = `unknown` поиск не закончен. `leftUsd: null` —
  продавец есть, а сумма не посчитана (ADR-0029).
- `CheckResult.iceHoldsUsd` — число (SPEC §9): `0` значит «безопасную сумму не называем»: лёд не держит или
  проверка прав, продажи или кошельков не закончена (в `checks` есть `unknown`). Внутри и в `/api/curve` «не держит» — `null`.
- `liquidity.firstPool = null` — кластеры не ищем, их проверка `unknown`.
- `/api/stress` с `cluster` или `holder` берёт отчёт `/api/clusters` из кэша; отчёта ещё нет — `INVALID_INPUT` с просьбой
  сначала запросить `/api/clusters`.

## Ключи Redis

| Ключ | Что | Срок |
| --- | --- | --- |
| `cache:<маршрут>:<вход>` | ответ маршрута | SPEC §9 |
| `rate:<вид>:<ip>` | счётчик, вид — `check`, `ai` или `screen` (ADR-0036) | 60 с |
| `card:<id>` | `CardSnapshot` | 90 дней |
| `holders:<coinType>` | `HolderScan` из `npm run scan -- --holders <coinType>` (ADR-0024) | до следующего прогона |
