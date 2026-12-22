// Текст без AI (SPEC §1.4, §8.3) и статусы обещаний: всё считает код.
import type { ExplainInput, Explanation, Verdict } from "../../src/contracts/index.ts";

const HEADLINE: Record<Verdict["level"], string> = {
  solid: "Solid: the checks we ran found no serious risk.",
  cracking: "Cracking: read the risks before you buy.",
  broken: "Broken: this purchase carries a serious risk.",
};

type Claim = ExplainInput["claims"][number];
type Status = Explanation["claims"][number]["status"];

// Списки разрешённых цитат, целиком: всё, чего здесь нет, — not checkable.
// Подтверждаем только продаваемость: права в warn (выпуском управляет контракт, заморозка из белого
// списка) тоже дают solid, поэтому «mint/freeze отключены» вердикт не доказывает.
const SELLABLE = /^(?:(?:this is )?(?:no|not a) honeypot|(?:you )?can sell(?: it)?|(?:fully )?sellable)$/i;
const SAFE = /^(?:(?:it is |it's |this is )?(?:(?:100%|totally|completely|fully) )?safe(?: to buy)?)$/i;
// Опровергает только своя причина вердикта.
const REFUTED_BY: [Verdict["reason"]["checkId"][], RegExp][] = [
  [["sellable"], SELLABLE],
  [["mint"], /^(?:mint(?:ing)? (?:is )?(?:disabled|revoked|renounced)|no (?:more )?mint(?:ing)?)$/i],
  [["freeze"], /^(?:freez(?:e|ing) (?:is )?(?:disabled|revoked|renounced)|no freez(?:e|ing))$/i],
  [["upgrade"], /^(?:(?:the )?contract is immutable|immutable contract|not upgradeable)$/i],
  [["exit"], /^(?:(?:deep|strong|huge) liquidity|liquidity is (?:deep|strong|huge))$/i],
  [["clusters", "queue"], /^(?:no (?:whales|insiders|clusters)|fair(?:ly)? (?:distributed|distribution|launch))$/i],
];

// ponytail: у кода есть только цитата и вердикт с одной причиной, поэтому узнаём лишь эти формулировки.
// Точнее — когда в ExplainInput придут результаты проверок (смена контракта).
function status({ type, quote }: Claim, { level, reason, preliminary }: Verdict): Status {
  if (type === "price_target" || type === "other") return "not checkable";
  const said = quote.trim().replace(/[.!]+$/, "");
  if (level === "solid") return !preliminary && SELLABLE.test(said) ? "supported" : "not checkable";
  if (level === "broken" && SAFE.test(said)) return "contradicted";
  // cracking бывает и из-за unknown (без суммы), права дают только broken.
  const refuted = REFUTED_BY.some(([ids, claim]) => ids.includes(reason.checkId) && claim.test(said));
  return refuted && (level === "broken" || reason.lossUsd !== null) ? "contradicted" : "not checkable";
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
