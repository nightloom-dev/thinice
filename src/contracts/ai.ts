import type { Check } from "./common";
import type { Verdict } from "./verdict";

export interface ParsedInput {
  kind: "token" | "wallet" | "post" | "unclear";
  ticker: string | null;
  coinType: string | null;
  amountUsd: number | null;
  claims: { quote: string; type: "price_target" | "safety" | "liquidity" | "holders" | "other" }[];
}

export interface Fact { id: string; value: string; about: string }   // ready to print: "$954.64"
export interface ExplainInput { verdict: Verdict; facts: Fact[]; claims: ParsedInput["claims"];
  checks?: Check[] }                     // missing: every claim is "not checkable"
export interface Explanation {
  text: string;
  by: "ai" | "template";
  claims: { quote: string; status: "supported" | "contradicted" | "not checkable" }[];
}
