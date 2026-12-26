// Свой сценарий (ADR-0031): кто продаёт до тебя и после, что с ценой по шагам и сколько вернётся. Без сети и React.
// Цену двигают только продажи из сценария и падение SUI: это не прогноз.
import { buy, priceDropAtLeastPct, priceDropPct, priceRisePct } from '../../lib/curve.ts';
import { QUEUE_PRESETS_PCT, SUI_DROP_PCT } from '../../lib/thresholds.ts';
import type { ClusterReport, Curves, QueueSource, TokenResponse } from '../../src/contracts';
import { type Share, shareOf, withTheirs } from '../ink/pen.ts';
import { exitOf } from '../safe.ts';
import { type OutcomeId, sellers, toTokens, type model } from './model.ts';

/** Доля выпуска в готовом исходе и в событии «создатель выпустил ещё». */
export const SUPPLY = QUEUE_PRESETS_PCT[2];

export interface ScenarioEvent {
  id: string;
  kind: 'sell' | 'sui' | 'block';
  title: string;                    // печать
  pen: string;                      // пером, до 5 слов
  tokens: number;                   // сколько монет продают; NaN — продавец есть, а количество неизвестно
  x?: QueueSource;                  // продавец в запросе точной котировки; есть у каждого 'sell'
  share?: Share;                    // доля выпуска у группы или держателя; нет — неизвестна
  dust?: boolean;                   // проверка закончена, и у группы 0% выпуска — меньше точности отчёта
}

/** События, для которых у этой монеты есть основания. Нет отчёта или прав — нет и их событий. */
export function events({ token, report }: { token?: TokenResponse; report?: ClusterReport }): ScenarioEvent[] {
  const info = token?.rights.token;
  const coins = (raw: string | null | undefined) => (raw == null || info?.decimals == null ? NaN : toTokens(raw, info.decimals));
  const list: ScenarioEvent[] = [];
  const add = (id: string, kind: ScenarioEvent['kind'], title: string, pen: string, tokens = 0, x?: QueueSource, share?: Share, dust?: boolean) =>
    list.push({ id, kind, title, pen, tokens, x, share, dust });

  // Номер группы — как в списке и на графе: пустые группы его тоже занимают.
  const linked = report?.clusters.filter((c) => c.kind === 'linked') ?? [];
  for (const seller of report ? sellers(report) : []) {
    if (BigInt(seller.tokens) === 0n) continue; // группа уже всё продала
    const tokens = coins(seller.tokens), share = shareOf(seller.supplyPct);
    if ('address' in seller) {
      // Без полного обхода держатель крупнейший только среди разобранных (ADR-0024).
      if (seller.scannedAt) add('holder', 'sell', 'The largest holder sells', 'the largest holder', tokens, { source: 'holder' }, share);
      else add('holder', 'sell', 'The largest among analysed wallets sells', 'largest among analysed', tokens, { source: 'holder' }, share);
      continue;
    }
    const x: QueueSource = { source: 'cluster', clusterId: seller.id };
    const dust = seller.supplyPct === 0 && report!.check.status !== 'unknown';
    if (seller.kind === 'creator') {
      // Чья группа и сколько в ней: рядом с «390 linked wallets» имя без числа читалось как «все вместе».
      const many = seller.wallets.length > 1 && `creator’s ${seller.wallets.length} wallets`;
      add(seller.id, 'sell', many ? `The ${many} sell` : 'The creator sells', `the ${many || 'creator'}`, tokens, x, share, dust);
    } else {
      const name = `${seller.wallets.length} linked wallets`;
      // Кошельков поровну — по числу группы в списке не различить.
      const twin = linked.some((c) => c !== seller && BigInt(c.tokens) > 0n && c.wallets.length === seller.wallets.length);
      const group = `group ${linked.indexOf(seller) + 1}`;
      add(seller.id, 'sell', twin ? `${name} sell (${group})` : `${name} sell`, twin ? `${name}, ${group}` : name, tokens, x,
        shareOf(seller.supplyPct, report!.check.status === 'unknown'), dust);
    }
  }

  if (token && info) {
    const { pools, mainPool } = token.liquidity;
    const pair = pools.find((p) => p.address === mainPool)?.pair.split(' / ');
    // У самой SUI вторая монета пары — не SUI: выручка от него не зависит.
    if (info.symbol !== 'SUI' && pair?.includes('SUI')) add('sui', 'sui', `SUI falls ${SUI_DROP_PCT}%`, `SUI falls ${SUI_DROP_PCT}%`);
    const [mint, freeze] = token.rights.checks;
    if (mint.status !== 'ok') add('mint', 'sell', `The creator mints ${SUPPLY}%`, `creator mints ${SUPPLY}%`, (coins(info.supply) * SUPPLY) / 100, { source: 'preset', supplyPct: SUPPLY });
    if (freeze.status !== 'ok') add('freeze', 'block', 'The creator blocks sales', 'sales blocked');
  }
  return list;
}

const supplyId = (pct: number) => `supply-${pct}`;

/** Все события экрана: ещё доли выпуска (SPEC §6.3) и закрытые продажи монеты, которую продать нельзя. */
export const screenEvents = (token: TokenResponse | undefined, m: ReturnType<typeof model>): ScenarioEvent[] => [
  ...events({ token, report: m.counted }),
  ...QUEUE_PRESETS_PCT.map((supplyPct): ScenarioEvent => ({
    id: supplyId(supplyPct), kind: 'sell', title: `${supplyPct}% of supply sells`, pen: `${supplyPct}% of supply`,
    tokens: m.outcome(supplyPct).tokens, x: { source: 'preset', supplyPct },
  })),
  { id: 'blocked', kind: 'block', title: 'Sales are blocked', pen: 'sales blocked', tokens: 0 },
];

/**
 * Готовый исход как набор событий. `base` — базовый источник из model(): крупнейшая группа. Группу с 0% выпуска сюда не
 * берём: «group 1 sells» спорило бы с «no insider wallets». Поставил её человек — рисуем.
 */
export function eventsOf(outcome: OutcomeId, all: ScenarioEvent[], base: QueueSource): string[] {
  if (outcome === 'you') return [];
  if (typeof outcome === 'number') return [supplyId(outcome)];
  const found = all.filter((e) => e.x && e.x.source !== 'preset' && !e.dust);
  return found.filter(({ x }) => outcome === 'all' || (outcome === 'holder' ? x!.source === 'holder'
    : x!.source === 'cluster' && base.source === 'cluster' && x!.clusterId === base.clusterId)).map((e) => e.id);
}

/** События одно за другим, поровну до твоей продажи. */
export const inTurn = (ids: string[], sellAt: number) =>
  Object.fromEntries(ids.map((id, i) => [id, Math.round((sellAt * (i + 1)) / (ids.length + 1))]));

/** Сценарий: событие → шаг 0…11 и шаг своей продажи. Событие после неё сумму не меняет. */
export interface Plan { at: Record<string, number>; sellAt: number }

/** Доля выпуска в сценарии одна: новая заменяет прежнюю. */
const put = (at: Plan['at'], id: string, step: number): Plan['at'] => {
  const isShare = (other: string) => QUEUE_PRESETS_PCT.some((pct) => supplyId(pct) === other);
  return { ...Object.fromEntries(Object.entries(at).filter(([other]) => !isShare(id) || !isShare(other))), [id]: step };
};

/** Поставить событие или снять. Новое встаёт посередине самого длинного промежутка до своей продажи. */
export function toggled({ at, sellAt }: Plan, id: string): Plan {
  if (id in at) return { sellAt, at: Object.fromEntries(Object.entries(at).filter(([other]) => other !== id)) };
  const taken = [0, ...Object.values(at).filter((step) => step < sellAt), sellAt].sort((a, b) => a - b);
  const gaps = taken.slice(1).map((to, i) => ({ from: taken[i]!, size: to - taken[i]! }));
  const { from, size } = gaps.reduce((widest, gap) => (gap.size > widest.size ? gap : widest));
  return { sellAt, at: put(at, id, from + Math.ceil(size / 2)) };
}

/** Сценарий в адресе страницы: «linked-1.6_sui.9_sell.11». */
export const planText = ({ at, sellAt }: Plan) => [...Object.entries(at), ['sell', sellAt]].map((pair) => pair.join('.')).join('_');
/** Адрес пишут и руками: чужие шаги пропускаем, чужие id отсеет список событий монеты. Нет своей продажи — сценария нет. */
export function readPlan(text: string | null, last: number): Plan | undefined {
  let steps: Plan['at'] = {};
  // Сервер разбирает адрес тоже: длинный мусор обрезаем, столько событий у монеты не бывает.
  for (const pair of (text ?? '').split('_', 100)) {
    const [, id, step] = pair.match(/^(.+)\.(\d+)$/) ?? [];
    if (id && Number(step) <= last) steps = put(steps, id, Number(step));
  }
  const { sell: sellAt, ...at } = steps;
  return sellAt === undefined ? undefined : { at, sellAt };
}

/** «390 linked wallets sell their 6.66% of supply first», «SUI falls 10%» — для фразы после «if». */
export const inWords = (events: ScenarioEvent[]) => events.map((e) =>
  withTheirs(e.title.replace(/^The /, 'the ').replace(/sells?(?= \(|$)/, '$& first'), e.share));

/**
 * Цена после каждого из четырёх шагов от p0; за сеткой — предел: выше она не будет (ADR-0037). null — продавцы неизвестны,
 * undefined — шага нет (до вас никто не продаёт; в «Holding» нет покупки и возврата цены).
 */
export function steps(c: Curves, amountUsd: number, tokens: number | null, p0: number, holding?: number, tvlUsd = 0) {
  const fall = (sold: number) => priceDropPct(c, sold) ?? priceDropAtLeastPct(c, sold, tvlUsd);
  const after = (pct: number | null, sign: 1 | -1) => (pct === null ? null : p0 * (1 + (sign * pct) / 100));
  const q = holding ?? buy(c, amountUsd);
  return [
    holding === undefined ? after(priceRisePct(c, amountUsd), 1) : undefined,
    holding === undefined ? p0 : undefined,
    tokens === 0 ? undefined : after(tokens === null ? null : fall(tokens), -1),
    after(tokens === null || q === null ? null : fall(tokens + q), -1),
  ] as const;
}

export interface ScenarioInput {
  curves: Curves;
  amountUsd: number;
  holding?: number;                 // монет на руках: покупки нет
  events: ScenarioEvent[];
  at: Record<string, number>;       // id события → шаг 0…11; события без шага в сценарии нет
  sellAt: number;                   // шаг, на котором продаёшь ты
  tvlUsd?: number;                  // денег в пулах: предел за краем кривой
  more?: boolean;                   // продавцов может быть больше названных: кошельки проверены не до конца
  quoted: ReturnType<typeof model>['quoted']; // из model(): тот же набор продавцов — та же сумма, что у готового исхода
  capped?: ReturnType<typeof model>['capped']; // оттуда же: предел не выше суммы за меньшей продажей
}

/**
 * Цена в конце каждого из 12 шагов — долей от цены до покупки; покупка — на шаге 0, к шагу 1 цена вернулась (SPEC §2).
 * Час задаёт только порядок. Событие на одном шаге с твоей продажей — раньше неё: сумму не завышаем.
 * kept — какая доля выручки остаётся: SUI упал — меньше 1, продажи закрыты — 0.
 * atMost — не точное число, а предел сверху: продают больше, чем покрывает кривая. У суммы — и когда продавцов может быть
 * больше (`more`). Цена шага внутри сетки — оценка за названными продавцами, она не предел: «under» о ней не пишем.
 * stamp — время точной котировки, если сумма из неё; нет — сумма и время из кривой. Цена по шагам — всегда из кривой.
 */
export function runScenario({ curves, amountUsd, holding, events: all, at, sellAt, tvlUsd = 0, more, quoted, capped = (sum) => sum }: ScenarioInput) {
  const by = (step: number) => {
    // Складываем в порядке списка, а не часов: одинаковый набор — до последнего знака одна сумма.
    const happened = all.filter((e) => (at[e.id] ?? Infinity) <= step);
    return {
      sold: happened.reduce((sum, e) => sum + e.tokens, 0),
      who: happened.flatMap((e) => e.x ?? []),
      sui: happened.some((e) => e.kind === 'sui') ? 1 - SUI_DROP_PCT / 100 : 1,
      blocked: happened.some((e) => e.kind === 'block'),
    };
  };
  const { sold: soldBefore, who, sui, blocked } = by(sellAt);
  const quote = blocked ? undefined : quoted(who);
  const { usd: back, atMost } = capped(exitOf(curves, amountUsd, soldBefore, tvlUsd, { holding, quote, more }), soldBefore);
  const own = holding ?? buy(curves, amountUsd) ?? NaN;

  const frames = Array.from({ length: 12 }, (_, step) => {
    const now = by(step);
    const [bought, , others, out] = steps(curves, amountUsd, now.sold, now.sui, holding, tvlUsd);
    const yours = step >= sellAt && !blocked;
    let price: number | null;
    if (yours) price = out;
    else if (others !== undefined) price = others;
    else price = step === 0 && bought !== undefined ? bought : now.sui;
    return { step, price, atMost: price !== null && priceDropPct(curves, now.sold + (yours ? own : 0)) === null };
  });
  return {
    // SUI упал — предел остаётся круглым и не ниже настоящего.
    frames, exitUsd: blocked ? 0 : back === null ? null : atMost && sui < 1 ? Math.ceil(back * sui) : back * sui, atMost: !blocked && !!atMost,
    blocked, soldBefore, kept: blocked ? 0 : sui, stamp: atMost && quote?.usd == null ? undefined : quote?.stamp,
  };
}
