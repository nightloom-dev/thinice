// Контракт ai: docs/architecture/contracts/ai.md. Меняет только лид.
import type { Verdict } from "./verdict";

export interface ParsedInput {                                 // SPEC §8.1
  kind: "token" | "wallet" | "post" | "unclear";
  ticker: string | null;
  coinType: string | null;
  amountUsd: number | null;
  claims: { quote: string; type: "price_target" | "safety" | "liquidity" | "holders" | "other" }[];
}

export interface Fact { id: string; value: string; about: string }   // value — готовая строка: "$954.64"
export interface ExplainInput { verdict: Verdict; facts: Fact[]; claims: ParsedInput["claims"] }
export interface Explanation {
  text: string;                            // значения уже подставлены
  by: "ai" | "template";
  claims: { quote: string; status: "supported" | "contradicted" | "not checkable" }[];
}
