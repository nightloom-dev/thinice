import type { ExplainInput, Explanation, Fact } from "../../src/contracts/index.ts";
import { claimStatuses, template } from "./template.ts";

const MARK = /\{\{([^{}]*)\}\}/g;

/** null: rejected. A digit outside a {{tag}} could be an invented amount. */
export function render(text: string, facts: Fact[]): string | null {
  const values = new Map(facts.map((fact) => [fact.id, fact.value]));
  const rest = text.replace(MARK, "");
  if (!text.trim() || /\p{N}|\{\{|\}\}|scam|insider/iu.test(rest)) return null;
  if ([...text.matchAll(MARK)].some(([, id]) => !values.has(id!))) return null;
  return text.replace(MARK, (_, id: string) => values.get(id)!);
}

export function explanation(input: ExplainInput, aiText: string | null): Explanation {
  const text = aiText === null ? null : render(aiText, input.facts);
  return text === null ? template(input) : { text, by: "ai", claims: claimStatuses(input) };
}
