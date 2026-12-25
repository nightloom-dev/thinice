// Контракт api: docs/architecture/contracts/api.md. Меняет только лид.
import type { Explanation, ParsedInput } from "./ai";
import type { Check, Stamp } from "./common";
import type { Curves } from "./curve";
import type { LiquidityReport } from "./liquidity";
import type { TokenHit } from "./market";
import type { RightsReport } from "./rights";
import type { Proof } from "./simulate";
import type { Verdict } from "./verdict";

export type QueueSource =
  | { source: "cluster"; clusterId?: string }   // без id — крупнейший linked (ADR-0023)
  | { source: "holder" }
  | { source: "preset"; supplyPct: 0.2 | 0.5 | 1 };

export type ResolveResult =
  | { kind: "token"; coinType: string; amountUsd: number }
  | { kind: "choose"; options: TokenHit[]; amountUsd: number; stamp: Stamp;   // до 5
      claims?: ParsedInput["claims"]; truncated?: boolean }            // только из поста, ADR-0016
  | { kind: "wallet"; address: string }
  | { kind: "trade"; digest: string }                                  // P1, ADR-0010; в P0 не отдаём
  | { kind: "post"; coinType: string | null; amountUsd: number; claims: ParsedInput["claims"]; truncated: boolean }
  | { kind: "paste_text" }                                             // ссылка на X
  | { kind: "unclear" };

export interface TokenResponse {
  rights: RightsReport; sellable: Check; liquidity: LiquidityReport;
  lp?: Check; volume?: Check;                                          // P1, ADR-0010
}
export type CurveResponse = Curves & { iceHoldsUsd: number | null };
export interface StressResponse { returnedUsd: number | null; queueUsd: number | null; stamp: Stamp }
export type SimulateResponse = Proof & { curveUsd: number | null; leftUsd: number | null };

export interface CardSnapshot {              // SPEC §11.3
  id: string; coinType: string; symbol: string; amountUsd: number;
  verdict: Verdict; iceHoldsUsd: number | null; returnedUsd: number;
  queueUsd: number | null;            // первой выходит крупнейшая linked; нет её — null (ADR-0025)
  safe?: "none" | "unknown";          // безопасной суммы нет | не проверено; нет поля — верно iceHoldsUsd (ADR-0035)
  checkpoint: number; createdAt: string;
  pricesAt: string;                   // stamp.at кривой: из кэша она бывает старше карточки (ADR-0023)
}

export interface CheckResult {        // SPEC §9
  verdict: Verdict["level"];
  coinType: string; symbol: string; amountUsd: number;
  exit: { bestUsd: number; expectedUsd: number; breakevenPct: number };
  iceHoldsUsd: number;                // 0 — безопасной суммы нет: лёд не держит или проверка не закончена (A-35)
  queue: { source: "cluster" | "holder" | "preset"; supplyPct: number; leftUsd: number | null } | null;
                                      // null — впереди никого не нашли; leftUsd: null — есть, но не посчитано (ADR-0029)
  checks: Check[];
  checkpoint: number;
  generatedAt: string;
  pricesAt: string;                   // stamp.at кривой: цены бывают старше ответа (ADR-0029)
}
/** POST /api/explain: вердикт и время цен, по которым написан текст; null — кривой не было (ADR-0029). */
export type ExplainResponse = Explanation & { level: Verdict["level"]; pricesAt: string | null };
