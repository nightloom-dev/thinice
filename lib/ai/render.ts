// Ответ модели с метками {{id}} (SPEC §8.2, INV-15): числа подставляет только код.
import type { ExplainInput, Explanation, Fact } from "../../src/contracts/index.ts";
import { claimStatuses, template } from "./template.ts";

const MARK = /\{\{([^{}]*)\}\}/g;

/** null — ответ отброшен: пусто, цифра вне метки, неизвестная или сломанная метка, «scam»/«insider» (SPEC §5.3). */
export function render(text: string, facts: Fact[]): string | null {
  const values = new Map(facts.map((fact) => [fact.id, fact.value]));
  const rest = text.replace(MARK, "");
  if (!text.trim() || /\p{N}|\{\{|\}\}|scam|insider/iu.test(rest)) return null;
  if ([...text.matchAll(MARK)].some(([, id]) => !values.has(id!))) return null;
  return text.replace(MARK, (_, id: string) => values.get(id)!);
}

/** aiText — текст модели или null, если AI недоступен. */
export function explanation(input: ExplainInput, aiText: string | null): Explanation {
  const text = aiText === null ? null : render(aiText, input.facts);
  return text === null ? template(input) : { text, by: "ai", claims: claimStatuses(input) };
}
