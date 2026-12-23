# Контракт: ai

Поставщик `ai`. Потребитель `api`. SPEC §8.

## Разбор

Тип результата — дословно SPEC §8.1.

~~~ts
function parseInput(text: string, client: Anthropic): Promise<ParsedInput & { truncated: boolean } | null>;  // null — AI недоступен
~~~

`truncated` — вход длиннее 4,000 символов, экран об этом сообщает. `quote`, которой нет во входе, выброшена до возврата.

## Объяснение

~~~ts
interface Fact { id: string; value: string; about: string }   // value — готовая строка: "$954.64"
interface ExplainInput { verdict: Verdict; facts: Fact[]; claims: ParsedInput["claims"];
  checks?: Check[] }                     // ADR-0012: статус обещаний; нет — not checkable
interface Explanation {
  text: string;                            // значения уже подставлены
  by: "ai" | "template";
  claims: { quote: string; status: "supported" | "contradicted" | "not checkable" }[];
}
function explain(i: ExplainInput, client: Anthropic | null): Promise<Explanation>;   // не бросает: при сбое и без клиента — шаблон
~~~

- Модель видит `id` и `about`, пишет `{{id}}`. Значение подставляет код.
- `price_target` — всегда `not checkable`.
- `client = null` — вызывать AI нельзя (лимит на IP исчерпан): сразу шаблон (ADR-0021).
- `stamp` в `Explanation` нет: время цен добавляет `api` — `ExplainResponse.pricesAt` (ADR-0029).
- Имя, символ и пост идут отдельным блоком данных (INV-16).
