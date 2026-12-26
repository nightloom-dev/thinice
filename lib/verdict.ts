// Правила вердикта: SPEC §10, A-16, A-17, A-25, A-27. Чистая функция — работает и в браузере.
import type { CheckId } from "../src/contracts/common";
import type { Verdict, VerdictInput } from "../src/contracts/verdict";
import {
  BROKEN_LOSS_PCT, BROKEN_QUEUE_LOSS_PCT, CRACKING_CLUSTER_SUPPLY_PCT,
  CRACKING_LOSS_PCT, CRACKING_QUEUE_LOSS_PCT,
} from "./thresholds.ts";

type Reason = Verdict["reason"];
type Finding = Reason & { level: "cracking" | "broken" };

// Права и продаваемость: что говорим при danger и что именно не проверили при unknown.
const REQUIRED = [
  ["mint", "The supply can be increased", "mint rights"],
  ["freeze", "Your tokens can be frozen", "freeze rights"],
  ["upgrade", "The token contract can be changed", "upgrade rights"],
  ["sellable", "Selling this token failed", "that this token can be sold"],
] as const;

/** Правило то же, что у `usdSmall` (components/ink/pen.ts), импорт оттуда закрыт: меньше доллара — с центами, «$0.04». */
const usd = (n: number) => {
  const cents = n.toFixed(2);
  if (n > 0 && Number(cents) < 1) return cents === "0.00" ? "under $0.01" : `$${cents}`;
  return `$${Math.round(n).toLocaleString("en-US")}`;
};

/** `atMost` — сумма известна только как предел сверху (ADR-0037): потеря не меньше, и текст говорит «at least». */
export function decide(i: VerdictInput, atMost: { returned?: boolean; queue?: boolean } = {}): Verdict {
  const check = (id: CheckId) => i.checks.find((c) => c.id === id);
  // Нечисловой вход — как «нет кривой»: сравнения с NaN ложны и дали бы solid.
  const entryKnown = Number.isFinite(i.entryUsd) && i.entryUsd > 0;
  const entry = entryKnown ? usd(i.entryUsd) : "money";
  const lost = (left: number) => Math.max(0, i.entryUsd - left);
  const exitText = (loss: number) => `If price returns to where it was before you bought, you lose ${atMost.returned ? "at least " : ""}${usd(loss)} of your ${entry}`;
  const found: Finding[] = [];
  const add = (level: Finding["level"], checkId: Reason["checkId"], text: string, lossUsd: number | null = null) =>
    found.push({ level, checkId, text, lossUsd });

  for (const [id, danger, subject] of REQUIRED) {
    // Нет проверки в списке — то же, что unknown (SPEC §1.5).
    const status = check(id)?.status ?? "unknown";
    if (status === "danger") add("broken", id, `${danger}: your ${entry} is at risk`, entryKnown ? i.entryUsd : null);
    if (status === "unknown") add("cracking", id, `Could not verify ${subject} for your ${entry}`);
  }
  // Продать нельзя — впереди прав: при равных потерях главная первая, и это No way out (ADR-0027).
  // sellable в REQUIRED последняя, её находка сейчас в конце. unknown порядок не меняет.
  if (check("sellable")?.status === "danger") found.unshift(found.pop()!);

  if (!entryKnown || i.returnedUsd === null || !Number.isFinite(i.returnedUsd)) {
    add("cracking", "exit", `Could not estimate what your ${entry} would return`);
  } else {
    const loss = lost(i.returnedUsd);
    const pct = (loss * 100) / i.entryUsd;
    if (pct >= BROKEN_LOSS_PCT) add("broken", "exit", exitText(loss), loss);
    else if (pct > CRACKING_LOSS_PCT) add("cracking", "exit", exitText(loss), loss);
  }

  if (i.clusterQueueUsd === null) {
    // Найденного кластера нет — очереди тоже.
  } else if (!entryKnown || !Number.isFinite(i.clusterQueueUsd)) {
    add("cracking", "queue", `Could not estimate what your ${entry} would return if linked wallets sell first`);
  } else {
    const loss = lost(i.clusterQueueUsd);
    const pct = (loss * 100) / i.entryUsd;
    const text = `If linked wallets sell first, you lose ${atMost.queue ? "at least " : ""}${usd(loss)} of your ${entry}`;
    if (pct >= BROKEN_QUEUE_LOSS_PCT) add("broken", "queue", text, loss);
    else if (pct >= CRACKING_QUEUE_LOSS_PCT) add("cracking", "queue", text, loss);
  }

  const clusters = check("clusters");
  if (!clusters) add("cracking", "clusters", `Checking linked wallets for your ${entry}`);
  else if (clusters.status === "unknown" || (i.clustersSupplyPct !== null && !Number.isFinite(i.clustersSupplyPct))) add("cracking", "clusters", `Linked wallets are not fully checked for your ${entry}`);
  if (i.clustersSupplyPct !== null && Number.isFinite(i.clustersSupplyPct) && i.clustersSupplyPct >= CRACKING_CLUSTER_SUPPLY_PCT) {
    add("cracking", "clusters", `Linked wallets hold ${Number(i.clustersSupplyPct.toFixed(2))}% of supply and can sell before your ${entry}`);
  }

  const timing = check("entry")?.status;
  if (timing === "warn" || timing === "danger") add("cracking", "entry", `Your ${entry} would buy near the 24h high after a sharp rise`);

  const preliminary = !clusters;
  const level = found.some((f) => f.level === "broken") ? "broken" : found.length > 0 ? "cracking" : "solid";

  // Главная причина — самая дорогая среди причин итогового уровня; при равенстве — первая по порядку выше.
  const [main] = found.filter((f) => f.level === level).sort((a, b) => (b.lossUsd ?? -1) - (a.lossUsd ?? -1));
  if (main) {
    const { checkId, text, lossUsd } = main;
    return { level, reason: { checkId, text, lossUsd }, preliminary };
  }
  // solid: кривая есть, иначе выше была бы причина.
  const loss = lost(i.returnedUsd!);
  return { level, reason: { checkId: "exit", text: exitText(loss), lossUsd: loss }, preliminary };
}
