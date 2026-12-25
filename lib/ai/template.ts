// Текст без AI (SPEC §1.4, §8.3) и статусы обещаний: всё считает код.
import type { CheckId, ExplainInput, Explanation, Verdict } from "../../src/contracts/index.ts";

// Слова вердикта — как на экране (ADR-0027).
const HEADLINE: Record<Verdict["level"], [word: string, text: string]> = {
  solid: ["Safe", "the checks we ran found no serious risk."],
  cracking: ["Thin ice", "read the risks before you buy."],
  broken: ["Danger", "you could lose a large part of this money."],
};

// Продать нельзя — под угрозой вся сумма, а не её часть.
const headline = ({ level, reason }: Verdict) =>
  level === "broken" && reason.checkId === "sellable" ? ["No way out", "you could lose all of this money."] as const : HEADLINE[level];

export const verdictWord = (verdict: Verdict) => headline(verdict)[0];

type Claim = ExplainInput["claims"][number];

// ADR-0012: какие проверки отвечают за тему обещания. price_target и other сверять не с чем.
const TOPIC: Record<Claim["type"], CheckId[]> = {
  safety: ["mint", "freeze", "upgrade", "sellable"],
  holders: ["clusters"],
  liquidity: ["sellable"],
  price_target: [],
  other: [],
};

// ADR-0012: ok у проверки upgrade — «не опасно», а не «обновить нельзя». Обещание об обновлении верно только при втором.
const NO_UPGRADES = /upgrad|immutab|\bcode\b.*\bchang/i;

export function claimStatuses({ claims, checks = [] }: ExplainInput): Explanation["claims"] {
  const upgrade = checks.find(({ id }) => id === "upgrade");
  const upgradeable = upgrade?.status === "ok" && !upgrade.detail.includes("cannot be upgraded");
  return claims.map(({ quote, type }) => {
    const found = TOPIC[type].map((id) => checks.find((check) => check.id === id)?.status);
    const status = found.some((s) => s === "danger" || s === "warn") || (type === "safety" && upgradeable && NO_UPGRADES.test(quote))
      ? "contradicted"
      // Непереданная проверка темы — как unknown: «supported» только когда ok все.
      : found.length > 0 && found.every((s) => s === "ok") ? "supported" : "not checkable";
    return { quote, status };
  });
}

export function template(input: ExplainInput): Explanation {
  const { verdict, facts } = input;
  const text = [
    headline(verdict).join(": "),
    verdict.reason.text.replace(/[^.]$/, "$&."),
    ...facts.map((fact) => `${fact.about}: ${fact.value}.`),
    ...(verdict.preliminary ? ["Preliminary: still checking linked wallets."] : []),
  ].join("\n");
  return { text, by: "template", claims: claimStatuses(input) };
}
