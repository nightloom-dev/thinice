// Текст без AI (SPEC §1.4, §8.3) и статусы обещаний: всё считает код.
import type { CheckId, ExplainInput, Explanation, Verdict } from "../../src/contracts/index.ts";

const HEADLINE: Record<Verdict["level"], string> = {
  solid: "Solid: the checks we ran found no serious risk.",
  cracking: "Cracking: read the risks before you buy.",
  broken: "Broken: this purchase carries a serious risk.",
};

type Claim = ExplainInput["claims"][number];

// ADR-0012: какие проверки отвечают за тему обещания. price_target и other сверять не с чем.
const TOPIC: Record<Claim["type"], CheckId[]> = {
  safety: ["mint", "freeze", "upgrade", "sellable"],
  holders: ["clusters"],
  liquidity: ["sellable"],
  price_target: [],
  other: [],
};

export function claimStatuses({ claims, checks = [] }: ExplainInput): Explanation["claims"] {
  return claims.map(({ quote, type }) => {
    const found = TOPIC[type].map((id) => checks.find((check) => check.id === id)?.status);
    const status = found.some((s) => s === "danger" || s === "warn")
      ? "contradicted"
      // Непереданная проверка темы — как unknown: «supported» только когда ok все.
      : found.length > 0 && found.every((s) => s === "ok") ? "supported" : "not checkable";
    return { quote, status };
  });
}

export function template(input: ExplainInput): Explanation {
  const { verdict, facts } = input;
  const text = [
    HEADLINE[verdict.level],
    verdict.reason.text,
    ...facts.map((fact) => `${fact.about}: ${fact.value}.`),
    ...(verdict.preliminary ? ["Preliminary: still checking linked wallets."] : []),
  ].join("\n");
  return { text, by: "template", claims: claimStatuses(input) };
}
