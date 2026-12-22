// Текст без AI (SPEC §1.4, §8.3) и статусы обещаний: всё считает код.
import type { ExplainInput, Explanation, Verdict } from "../../src/contracts/index.ts";

const HEADLINE: Record<Verdict["level"], string> = {
  solid: "Solid: the checks we ran found no serious risk.",
  cracking: "Cracking: read the risks before you buy.",
  broken: "Broken: this purchase carries a serious risk.",
};

// Замки, сжигание LP и аудиты мы не проверяем: вердикт про такое обещание ничего не говорит.
const UNCHECKED = /\b(un)?(lock(ed|s)?|burn(ed|t|s)?|audit(ed|s)?)\b/i;

type Claim = ExplainInput["claims"][number];

// ponytail: у кода есть только тип обещания и вердикт с одной причиной, смысл цитаты не разбирается.
// Точнее — когда в ExplainInput придут результаты проверок (смена контракта).
function status({ type, quote }: Claim, { level, reason, preliminary }: Verdict): Explanation["claims"][number]["status"] {
  if (type === "price_target" || type === "other" || UNCHECKED.test(quote)) return "not checkable";
  if (level === "solid") return preliminary ? "not checkable" : "supported";
  // cracking бывает и из-за unknown, поэтому опровергаем только измеренным: broken или причиной с суммой.
  const measured = reason.lossUsd !== null;
  const contradicted =
    type === "safety" ? level === "broken"
    : type === "liquidity" ? measured && reason.checkId === "exit"
    : measured && (reason.checkId === "clusters" || reason.checkId === "queue");
  return contradicted ? "contradicted" : "not checkable";
}

export function claimStatuses({ claims, verdict }: ExplainInput): Explanation["claims"] {
  return claims.map((claim) => ({ quote: claim.quote, status: status(claim, verdict) }));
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
