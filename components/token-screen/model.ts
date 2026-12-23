// Сборка экрана токена: из ответов маршрутов — то, что получают блоки. Без сети и React.
import { depthUsd, queueUsd, returnedUsd, sell } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT, CRACKING_QUEUE_LOSS_PCT, QUEUE_PRESETS_PCT } from '../../lib/thresholds.ts';
import { decide } from '../../lib/verdict.ts';
import type { Remote } from '../load';
import type { Post } from '../post-memo';
import type { IfFirst, Sellers } from '../clusters';
import { depthText, NO_QUEUE_QUOTE, NO_SELL_ROUTE, usd } from '../ui';
import type {
  Check, Cluster, ClusterReport, CurveResponse, Curves, ExplainResponse, QueueSource, SimulateResponse, StressResponse, TokenResponse, Verdict,
} from '../../src/contracts';
import { safetyOf } from '../safe';

/** Ответ на запрос про конкретную сумму и очередь: для других он не годится. */
export interface Asked<T> extends Remote<T> { amountUsd: number; x: QueueSource }

export interface ScreenState {
  token: Remote<TokenResponse>;
  curve: Remote<CurveResponse>;
  clusters: Remote<ClusterReport>;
  wider?: Remote<CurveResponse>;            // повторный /api/curve (ADR-0015)
  amountUsd: number;
  holding?: number;                         // режим «Holding»: монет на руках; суммы — из кривой, без покупки и котировок
  outcome?: OutcomeId;                      // выбранный исход или сценарий; нет — linked, без группы — you
  settled?: number;                         // сумма, на которой ползунок остановили
  fixUsd?: number;                          // «Fix this trade» открыт: сумма плана, за ползунком — после остановки (AC-4)
  fixClosed?: boolean;                      // панель закрыта: скрыта, сумма плана не обновляется
  stress?: Asked<StressResponse>;           // котировка выбранного источника, если он не базовый
  base?: Asked<StressResponse>;             // котировка базового источника: по ней вердикт при любом выборе
  proof?: Asked<SimulateResponse & { at: string }>;
  explainUsd?: number;                      // сумма, для которой попросили объяснение кнопкой
  explain?: Remote<ExplainResponse> & { amountUsd: number; post?: Post };
  share?: Remote<{ id: string }>;           // запрос /api/verdict: пусто — в пути
}

/** Четыре исхода (ADR-0027) и доля выпуска из «Customize scenario» (SPEC §6.3). */
export type OutcomeId = 'you' | 'linked' | 'holder' | 'all' | (typeof QUEUE_PRESETS_PCT)[number];

/** Почему сумму посчитать нельзя: одни слова у экрана токена и у карты кошельков. */
export const NO_DECIMALS = 'Token decimals are unknown, so coin amounts cannot be converted.';
export const OUT_OF_RANGE = 'This amount is outside the measured range.';

const outcomeName = (id: OutcomeId) =>
  typeof id === 'number' ? `${id}% of supply dumps first`
    : { you: 'You sell first', linked: 'Linked wallets dump first', holder: 'Largest holder dumps first', all: 'All of them dump first' }[id];

export interface Risk { tone: 'bad' | 'warn' | 'unknown' | 'ok'; row: 'holders' | 'money' | 'rights'; title: string; detail: string; depth?: true }

const TONES = { danger: 'bad', warn: 'warn', unknown: 'unknown', ok: 'ok' } as const;
const ORDER: Risk['tone'][] = ['bad', 'warn', 'unknown', 'ok'];

const fromCheck = (row: Risk['row'], c: Check): Risk => ({ tone: TONES[c.status], row, title: c.title, detail: c.detail });

/** Причины из настоящих проверок, сначала худшие (DESIGN.md «Ответ и причины»). */
function risks(
  { token, curve, amountUsd, holding }: ScreenState, curves: Curves | undefined, counted: ClusterReport | undefined, failed: Check | undefined,
  queueLossPct: number | null,
): Risk[] {
  const found: Risk[] = [];
  const data = token.data;
  if (data) {
    const rights = [...data.rights.checks, data.sellable];
    const bad = rights.filter((c) => c.status !== 'ok');
    found.push(...bad.map((c) => fromCheck('rights', c)));
    if (!bad.length) found.push({ tone: 'ok', row: 'rights', title: 'Token rights are clean', detail: 'and a test sale went through' });
  } else if (token.error) found.push({ tone: 'unknown', row: 'rights', title: 'Token rights', detail: token.error.message });

  const linked = counted?.clusters.filter((c) => c.kind === 'linked') ?? [];
  if (failed) found.push(fromCheck('holders', failed));
  else if (counted?.check.status === 'unknown') found.push(fromCheck('holders', counted.check));
  else if (linked.length) {
    const wallets = linked.reduce((n, c) => n + c.wallets.length, 0);
    const supplyPct = linked.reduce((n, c) => n + c.supplyPct, 0);
    const heavy = supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT || (queueLossPct !== null && queueLossPct >= CRACKING_QUEUE_LOSS_PCT);
    found.push({ tone: heavy ? 'bad' : 'warn', row: 'holders', title: `${wallets} linked wallets hold ${supplyPct.toFixed(1)}%`, detail: 'and can sell before you' });
  } else if (counted) found.push({ tone: 'ok', row: 'holders', title: 'No linked wallets found', detail: `among ${counted.analysedWallets} analysed` });
  else if (data || token.error) found.push({ tone: 'unknown', row: 'holders', title: 'Linked wallets', detail: 'are still being checked' });

  if (curve.error && curve.error.code !== 'NO_MARKET') {
    found.push({ tone: 'unknown', row: 'money', title: 'Exit price', detail: curve.error.message, depth: true });
  }
  if (curves) {
    const depth = depthUsd(curves, 10);
    const shown = depthText(depth, curves.sell.at(-1)!.usd);
    const thin = depth !== null && depth < amountUsd;
    found.push({ tone: thin ? 'bad' : 'ok', row: 'money', title: `${thin ? 'Only ' : ''}${shown} holds a 10% drop`, detail: 'in the pools', depth: true });
  }
  if (data) {
    for (const c of [data.lp, data.volume, holding === undefined ? data.liquidity.entry.check : null, data.liquidity.feeCheck]) {
      if (c) found.push(fromCheck('money', c));
    }
  }
  return found.sort((a, b) => ORDER.indexOf(a.tone) - ORDER.indexOf(b.tone));
}

/**
 * Закрытые строки доказательств: ответ и значок. Значок — худшая причина строки; пока не все источники строки
 * ответили, зелёным он не бывает.
 */
function rows(
  { token, curve, clusters, amountUsd }: ScreenState, curves: Curves | undefined, counted: ClusterReport | undefined,
  all: Risk[], linkedQueueUsd: number | null,
): Record<Risk['row'], { tone: Risk['tone']; answer: string }> {
  const tone = (row: Risk['row'], complete: boolean) => {
    const worst = all.find((r) => r.row === row)?.tone ?? 'unknown';
    return worst === 'ok' && !complete ? 'unknown' : worst;
  };
  const failed = (message: string) => `Source error: ${message}`;

  const linked = counted?.clusters.filter((c) => c.kind === 'linked') ?? [];
  let holders: string;
  if (clusters.error) holders = failed(clusters.error.message);
  else if (!counted) holders = 'Checking linked wallets…';
  else if (counted.check.status === 'unknown') holders = counted.check.detail;
  else if (!linked.length) holders = `No linked wallets found among ${counted.analysedWallets} analysed`;
  else {
    // Сумма посчитана за крупнейшей группой: при нескольких группах процент и текст — тоже про неё.
    const one = linkedQueueUsd !== null && linked.length > 1;
    const supplyPct = one ? linked[0]!.supplyPct : linked.reduce((n, c) => n + c.supplyPct, 0);
    holders = `${one ? 'The largest linked group holds' : 'Linked wallets hold'} ${supplyPct.toFixed(1)}%.`;
    if (linkedQueueUsd !== null && token.data?.sellable.status !== 'danger') {
      holders += ` If ${one ? 'it sells' : 'they sell'} first, ${usd(linkedQueueUsd)} of your ${usd(amountUsd)} comes back`;
    }
  }

  let money: string;
  if (curve.error?.code === 'NO_MARKET') money = curve.error.message;
  else if (curves) money = `${depthText(depthUsd(curves, 10), curves.sell.at(-1)!.usd)} holds a 10% drop`;
  else money = curve.error ? failed(curve.error.message) : 'Measuring the pools…';
  // Значок — по худшей причине. Она не глубина — называем её, иначе значок без объяснения.
  const cause = all.find((r) => r.row === 'money');
  let note: string | undefined;
  // /api/token отказал — глубина из кривой есть, а значок unknown: называем непроверенное.
  if (curves && token.error) note = 'LP and volume were not checked';
  else if (curve.error?.code !== 'NO_MARKET' && cause && cause.tone !== 'ok' && !cause.depth) note = `${cause.title}: ${cause.detail}`;
  // Без двойной точки: «…» и точку из сообщения источника не повторяем.
  if (note) money = `${money.replace(/\.$/, '')}${money.endsWith('…') ? '' : '.'} ${note}`;

  const bad = all.find((r) => r.row === 'rights' && r.tone !== 'ok');
  let rights: string;
  if (token.error) rights = failed(token.error.message);
  else if (!token.data) rights = 'Checking token rights…';
  else rights = bad ? `${bad.title}: ${bad.detail}` : 'Token rights are clean and a test sale went through';

  return {
    holders: { tone: tone('holders', !!counted), answer: holders },
    money: { tone: curve.error?.code === 'NO_MARKET' ? 'bad' : tone('money', !!token.data && !!curves), answer: money },
    rights: { tone: tone('rights', !!token.data), answer: rights },
  };
}

export const toTokens = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;
const largestLinked = (report?: ClusterReport): Cluster | undefined => report?.clusters.find((c) => c.kind === 'linked');

/** Крупнейший держатель, если его нет ни в одной группе. */
function outsideHolder(report: ClusterReport) {
  const holder = report.largestHolder;
  return holder && !report.clusters.some((c) => c.wallets.includes(holder.address)) ? holder : undefined;
}

/** Все, кто может продать раньше (ADR-0027): каждая группа и крупнейший держатель вне их. Та же сумма, что в /api/curve. */
export const sellers = (report: ClusterReport) => {
  const outside = outsideHolder(report);
  return [...report.clusters, ...(outside ? [outside] : [])];
};
const rawSum = (list: { tokens: string }[]) => String(list.reduce((sum, c) => sum + BigInt(c.tokens), 0n));

/** Кривая посчиталась раньше кластеров: вход поверх всех продавцов не влез в её сетку. */
function needsWiderCurve({ token, curve, clusters }: ScreenState): boolean {
  const decimals = token.data?.rights.token.decimals;
  const entry = curve.data?.buy.at(-1);
  const top = curve.data?.sell.at(-1);
  if (decimals == null || !clusters.data || !entry || !top) return false;
  const all = toTokens(rawSum(sellers(clusters.data)), decimals);
  // Допуск — на плавающую точку: сервер берёт ту же сумму в целых единицах монеты.
  return all > 0 && all + entry.tokens > top.tokens * (1 + 1e-9);
}

export const sameRequest = (a: Asked<unknown>, amountUsd: number, x: QueueSource) =>
  a.amountUsd === amountUsd && JSON.stringify(a.x) === JSON.stringify(x);

export const answerFor = (s: ScreenState, amountUsd: number, x: QueueSource) =>
  [s.stress, s.base].find((a) => a && sameRequest(a, amountUsd, x));

/**
 * Базовый источник: крупнейший linked, без него держатель, иначе 1% выпуска (SPEC §6.3). По нему вердикт,
 * и он же уходит в /api/stress за «You sell first» и «All of them», у которых своего источника нет.
 */
function baseSource(report?: ClusterReport): QueueSource {
  const id = largestLinked(report)?.id;
  if (id !== undefined) return { source: 'cluster', clusterId: id };
  return report?.largestHolder ? { source: 'holder' } : { source: 'preset', supplyPct: QUEUE_PRESETS_PCT[2] };
}

function sourceOf(id: OutcomeId, report?: ClusterReport): QueueSource {
  if (typeof id === 'number') return { source: 'preset', supplyPct: id };
  return id === 'holder' ? { source: 'holder' } : baseSource(report);
}

/**
 * Точная котировка, которую пора запросить. Пока кластеры не пришли и не отказали, источник cluster / holder
 * не определён (id неизвестен, отчёта нет в кэше сервера) — остановленная сумма ждёт.
 */
export function dueQuote(s: ScreenState): { amountUsd: number; x: QueueSource } | undefined {
  const { x, base, queueReady } = model(s);
  if (s.holding !== undefined || !queueReady || s.settled !== s.amountUsd) return undefined;
  // Сначала выбранный источник, затем базовый — для вердикта.
  const due = [x, ...(s.clusters.data || s.clusters.error ? [base] : [])].find((q) => !answerFor(s, s.amountUsd, q));
  return due && { amountUsd: s.amountUsd, x: due };
}

/** На экране снова ввели пост или тикер с суммой открытия: ползунок возвращается на неё, план «Fix this trade» — за ним. */
export function reopened(s: ScreenState, amountUsd: number): ScreenState {
  return {
    ...s,
    amountUsd,
    holding: undefined,
    explainUsd: undefined,
    // Прежний пост и его статусы убираем сразу, не дожидаясь кластеров.
    explain: undefined,
    // Остановка на другой сумме забыта; на той же — котировка, ждущая кластеров, не теряется.
    ...(s.amountUsd !== amountUsd && { settled: undefined }),
    ...(s.fixUsd !== undefined && !s.fixClosed && { fixUsd: amountUsd }),
  };
}

/** Сколько вернётся, если `tokens` проданы раньше: в «Holding» — S(X + Q) − S(X), без покупки. */
export function exitUsd(c: Curves, amountUsd: number, tokens: number, holding?: number): number | null {
  if (holding === undefined) return queueUsd(c, amountUsd, tokens);
  const before = sell(c, tokens);
  const after = sell(c, tokens + holding);
  return before === null || after === null ? null : after - before;
}

export function model(s: ScreenState) {
  const { token, clusters, holding } = s;
  const curve = s.wider?.data ? s.wider : s.curve;
  // От чего считается потеря: сумма покупки, а в «Holding» — монеты по середине между ценой покупки и продажи (A-46).
  const bid = curve.data?.sell[0];
  const ask = curve.data?.buy[0];
  const amountUsd = holding === undefined ? s.amountUsd
    : bid && ask ? holding * Math.sqrt((ask.usd / ask.tokens) * (bid.usd / bid.tokens)) : 0;
  const recurve = needsWiderCurve(s);
  const info = token.data?.rights.token;
  const decimals = info?.decimals ?? null;
  const tokenSettled = !!(token.data || token.error);
  // Отчёт, по которому уже можно считать: без decimals и пока едет широкая кривая — «ещё считаем».
  const counted = tokenSettled && !(recurve && !s.wider) ? clusters.data : undefined;
  // NaN — количество есть, но посчитать его нельзя: кривая на нём даёт null.
  const coins = (raw: string) => (decimals === null ? NaN : toTokens(raw, decimals));
  const linked = largestLinked(counted);
  const clusterTokens = linked ? coins(linked.tokens) : null;
  const clustersSupplyPct = counted && counted.check.status !== 'unknown'
    ? counted.clusters.filter((c) => c.kind === 'linked').reduce((sum, c) => sum + c.supplyPct, 0) : null;

  // Исходы, у которых есть продавцы: группы нет — её исхода нет; держатель внутри группы — его исхода нет.
  const found: OutcomeId[] = [
    'you',
    ...(linked ? ['linked' as const] : []),
    ...(counted && outsideHolder(counted) ? ['holder' as const] : []),
    ...(counted && sellers(counted).length > 1 ? ['all' as const] : []),
  ];
  const initial: OutcomeId = linked ? 'linked' : 'you';
  const shown = s.outcome !== undefined && (typeof s.outcome === 'number' || found.includes(s.outcome)) ? s.outcome : initial;
  const x = sourceOf(shown, clusters.data);
  const base = baseSource(clusters.data);
  const queueReady = typeof shown === 'number' || !!clusters.data || !!clusters.error;

  const checks: Check[] = token.data
    ? [...token.data.rights.checks, token.data.sellable, token.data.liquidity.feeCheck,
      ...(holding === undefined ? [token.data.liquidity.entry.check] : [])] : [];
  if (counted) checks.push(counted.check);
  // Отказ маршрута — не «ещё считаем»: проверка unknown.
  else if (clusters.error) checks.push({ id: 'clusters', status: 'unknown', title: 'Linked wallets', detail: clusters.error.message, source: '/api/clusters' });

  const curves = curve.data;
  // Точная котировка — про покупку на сумму: держателю она не годится.
  const quoteFor = (source: QueueSource) => (holding === undefined ? answerFor(s, amountUsd, source)?.data : undefined);
  /**
   * Сумма набора продавцов из точной котировки: никого — базовая, один — его. Нет её — считает кривая; у нескольких
   * продавцов своей котировки не бывает. usd: null — посчитать нельзя, кривая не подставляется.
   */
  const quoted = (who: QueueSource[]) => {
    const quote = who.length > 1 ? undefined : quoteFor(who[0] ?? base);
    return quote && { usd: who.length ? quote.queueUsd : quote.returnedUsd, stamp: quote.stamp };
  };
  const fromCurve = !curves ? null : holding === undefined ? returnedUsd(curves, amountUsd) : sell(curves, holding);
  const afterOthers = (tokens: number) => (curves ? exitUsd(curves, amountUsd, tokens, holding) : null);
  // Вердикт от переключателя не зависит: только базовая котировка, пока её нет — кривая.
  const judged = quoteFor(base);
  const noMarket = s.curve.error?.code === 'NO_MARKET';
  let verdict: Verdict | undefined;
  let sellFirst: Verdict | undefined;       // без потерь на выходе и очереди: остаётся то, что от суммы не зависит
  // Очередь за группой посчитать нельзя: точная котировка отказала или кривая её не покрывает.
  let queueGap: 'refused' | 'uncovered' | undefined;
  if (tokenSettled && (curves || s.curve.error)) {
    // Для decide() null — «кластера нет». Кластер есть, но очередь не посчитать — NaN: лёд не зелёный.
    const clusterQueueUsd = clusterTokens === null ? null
      : (judged ? judged.queueUsd : afterOthers(clusterTokens)) ?? NaN;
    // Без decimals причина другая, её называет answer.reason.
    if (holding === undefined && Number.isNaN(clusterQueueUsd) && decimals !== null) queueGap = judged?.queueUsd === null ? 'refused' : 'uncovered';
    const input = {
      checks,
      entryUsd: amountUsd,
      returnedUsd: judged ? judged.returnedUsd : fromCurve,
      clusterQueueUsd,
      clustersSupplyPct,
    };
    verdict = decide(input);
    // Тексты decide() про выход говорят о покупке, которой здесь нет.
    if (holding !== undefined && verdict.reason.checkId === 'exit' && verdict.reason.lossUsd !== null) {
      verdict = { ...verdict, reason: { ...verdict.reason, text: `If you sell now, you lose ${usd(verdict.reason.lossUsd)} of your ${usd(amountUsd)}` } };
    }
    sellFirst = decide({ ...input, returnedUsd: amountUsd, clusterQueueUsd: null });
  }

  /** X — сколько монет продано до вас; NaN — продавцы есть, а количество неизвестно. */
  const ahead = (id: OutcomeId): number => {
    if (id === 'you') return 0;
    if (typeof id === 'number') return info?.supply == null ? NaN : (coins(info.supply) * id) / 100;
    if (id === 'linked') return clusterTokens!;
    return coins(id === 'holder' ? counted!.largestHolder!.tokens : rawSum(sellers(counted!)));
  };
  const outcome = (id: OutcomeId) => {
    const tokens = ahead(id);
    const quote = id === 'all' ? undefined : quoted(id === 'you' ? [] : [sourceOf(id, clusters.data)]);
    const sum = quote ? quote.usd : id === 'you' ? fromCurve : afterOthers(tokens);
    return { id, name: outcomeName(id), tokens, usd: sum, quoted: !!quote, stamp: quote?.stamp ?? curves?.stamp };
  };
  const outcomes = (typeof shown === 'number' ? [...found, shown] : found).map(outcome);
  const chosen = outcomes.find((o) => o.id === shown)!;

  const report = clusters.data && {
    ...clusters.data,
    clusters: clusters.data.clusters.map((c) => {
      const tokens = coins(c.tokens);
      return { ...c, valueUsd: curves ? sell(curves, tokens) : null };
    }),
  };

  const linkedQueueUsd = outcomes.find((o) => o.id === 'linked')?.usd ?? null;
  // Сколько вернётся пользователю, если продавец выйдет первым. Есть точная котировка за ним — из неё.
  const first = (tokens: string, source: QueueSource): IfFirst =>
    quoted([source]) ?? { usd: afterOthers(coins(tokens)), stamp: curves?.stamp };
  const holder = clusters.data?.largestHolder;
  const sellersFirst: Sellers = {
    amountUsd,
    groups: Object.fromEntries((clusters.data?.clusters ?? []).map((c) => [c.id, first(c.tokens, { source: 'cluster', clusterId: c.id })])),
    holder: holder ? first(holder.tokens, { source: 'holder' }) : undefined,
  };

  const known = outcomes.filter((o) => o.usd !== null).sort((a, b) => a.usd! - b.usd!);
  const worst = known[0];
  // Пока очередь не посчитана или исход один (сравнивать не с чем), «худший случай» не называем.
  const complete = !!counted && outcomes.length > 1 && known.length === outcomes.length;

  /** Почему выбранную сумму посчитать нельзя. */
  const reason = chosen.usd !== null ? undefined
    : shown !== 'you' && tokenSettled && decimals === null ? NO_DECIMALS
      : chosen.quoted ? (shown === 'you' ? NO_SELL_ROUTE : NO_QUEUE_QUOTE)
        : holding !== undefined ? OUT_OF_RANGE
          : `${OUT_OF_RANGE} It needs an exact quote.`;

  const sellable = token.data?.sellable.status;
  // Продать нельзя или рынка нет — «No way out»; уровень в API тот же.
  const dead = noMarket || sellable === 'danger';
  // Продать нельзя — главная сумма $0, как на карточке; сумм выхода нет нигде на экране.
  const unsellable = sellable === 'danger';
  const safety = safetyOf(checks);

  const answer = {
    shown: unsellable ? undefined : shown,
    sumUsd: unsellable ? 0 : chosen.usd,
    reason: unsellable ? undefined : reason,
    estimate: !unsellable && shown === 'all',
    worst: unsellable || worst === undefined || !complete ? undefined : { outcome: worst.id, usd: worst.usd! },
    stamp: chosen.stamp,
    queueGap: unsellable ? undefined : queueGap,
    analysedOnly: !holder?.scannedAt, // без полного обхода держатель — только среди разобранных (ADR-0024)
  };
  const failedClusters = !clusters.data && clusters.error ? checks.find((c) => c.id === 'clusters') : undefined;

  const basis = { ...s, amountUsd };
  const all = risks(basis, curves, counted, failedClusters,
    linkedQueueUsd === null ? null : (1 - linkedQueueUsd / amountUsd) * 100);

  return {
    answer, dead, unsellable, safety,
    risks: all.slice(0, 5),
    rows: rows(basis, curves, counted, all, linkedQueueUsd),
    amountUsd,
    info, decimals, tokenSettled, x, base, queueReady, recurve, curves, quoted, outcomes, verdict, counted, report, noMarket,
    sellers: unsellable ? undefined : sellersFirst,
    // Стоимость групп ещё неоткуда взять: нет прав, нет кривой или едет широкая.
    valueLoading: !tokenSettled || (!curve.data && !curve.error) || (recurve && !s.wider),
    // Всё, что ползунок показывает о сумме: те же уровень и проверки, что наверху.
    slider: {
      // До ответа о правах сумму не называем безопасной: проверок ещё нет.
      curves: noMarket ? null : tokenSettled ? curves : undefined,
      verdict,
      sellFirst,
      returnedUsd: outcomes.find((o) => o.id === 'you')!.usd,
      dead,
      safety,
    },
  };
}
