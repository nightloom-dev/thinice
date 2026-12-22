// Контракт common: docs/architecture/contracts/common.md. Меняет только лид.
export type CheckId =
  | "mint" | "freeze" | "upgrade" | "sellable" | "clusters" | "entry" | "pool_fee" | "lp" | "volume";

export type Status = "ok" | "warn" | "danger" | "unknown";           // SPEC §9

export interface Check {                                              // SPEC §9, CheckResult.checks
  id: CheckId; status: Status; title: string; detail: string; source: string;
}

export interface Stamp { source: string; at: string; checkpoint?: number }  // §12: у каждой цифры источник и время

export type ErrorCode = "INVALID_INPUT" | "TOKEN_NOT_FOUND" | "NO_MARKET" | "RATE_LIMITED" | "UPSTREAM_UNAVAILABLE";
export interface ApiError { error: { code: ErrorCode; message: string } }   // SPEC §9
