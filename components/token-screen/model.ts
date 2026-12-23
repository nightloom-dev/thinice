// Сборка экрана токена: из ответов маршрутов — то, что получают блоки. Без сети и React.
import { depthUsd, queueUsd, returnedUsd, sell } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT, CRACKING_QUEUE_LOSS_PCT, QUEUE_PRESETS_PCT } from '../../lib/thresholds.ts';
import { decide } from '../../lib/verdict.ts';
import type { Remote } from '../load';
import type { Post } from '../post-memo';
import type { IfFirst, Sellers } from '../clusters';
import { depthText, usd } from '../ui';
import type {
  Check, Cluster, ClusterReport, CurveResponse, Curves, ExplainResponse, QueueSource, SimulateResponse, StressResponse, TokenResponse, Verdict,
} from '../../src/contracts';

/** Ответ на запрос про конкретную сумму и очередь: для других он не годится. */
export interface Asked<T> extends Remote<T> { amountUsd: number; x: QueueSource }

export interface ScreenState {
  token: Remote<TokenResponse>;
  curve: Remote<CurveResponse>;
  clusters: Remote<ClusterReport>;
  wider?: Remote<CurveResponse>;            // повторный /api/curve (ADR-0015)
  amountUsd: number;
  choice?: QueueSource;                     // выбор пользователя; нет — по умолчанию
  outcome?: Outcome;                        // исход в главной сумме; нет — linked, без группы — you
  settled?: number;                         // сумма, на которой ползунок остановили
  fixUsd?: number;                          // «Fix this trade» открыт: сумма плана, за ползунком — после остановки (AC-4)
  fixClosed?: boolean;                      // панель закрыта: скрыта, сумма плана не обновляется
  stress?: Asked<StressResponse>;           // котировка очереди preset / holder
  linked?: Asked<StressResponse>;           // котировка за крупнейшим linked: по ней вердикт при любом выборе
  proof?: Asked<SimulateResponse & { at: string }>;
  explainUsd?: number;                      // сумма, для которой попросили объяснение кнопкой
  explain?: Remote<ExplainResponse> & { amountUsd: number; post?: Post };
  share?: Remote<{ id: string }>;           // запрос /api/verdict: пусто — в пути
}

/** «You sell first» и «Linked wallets dump first»; остальные исходы — вместе с графиком. */
export type Outcome = 'you' | 'linked';

export interface Risk { tone: 'bad' | 'warn' | 'unknown' | 'ok'; row: 'holders' | 'money' | 'rights'; title: string; detail: string; depth?: true }

const TONES = { danger: 'bad', warn: 'warn', unknown: 'unknown', ok: 'ok' } as const;
const ORDER: Risk['tone'][] = ['bad', 'warn', 'unknown', 'ok'];

const fromCheck = (row: Risk['row'], c: Check): Risk => ({ tone: TONES[c.status], row, title: c.title, detail: c.detail });

/** Причины из настоящих проверок, сначала худшие (DESIGN.md «Ответ и причины»). */
function risks(
  { token, curve, amountUsd }: ScreenState, curves: Curves | undefined, counted: ClusterReport | undefined, failed: Check | undefined,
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
    for (const c of [data.lp, data.volume, data.liquidity.entry.check, data.liquidity.feeCheck]) {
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
    if (linkedQueueUsd !== null) {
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

const toTokens = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;
const largestLinked = (report?: ClusterReport): Cluster | undefined => report?.clusters.find((c) => c.kind === 'linked');

/** Кривая посчиталась раньше кластеров, и крупнейшая группа не влезла в её сетку. */
function needsWiderCurve({ token, curve, clusters }: ScreenState): boolean {
  const decimals = token.data?.rights.token.decimals;
  const biggest = clusters.data?.clusters[0];
  const top = curve.data?.sell.at(-1);
  return decimals != null && !!biggest && !!top && toTokens(biggest.tokens, decimals) > top.tokens;
}

/** Выбор пользователя, пока он возможен; иначе следующий источник SPEC §6.3 (A-26). */
function queueSource(choice: QueueSource | undefined, report?: ClusterReport): QueueSource {
  const missing = (s: QueueSource) => report !== undefined
    && ((s.source === 'cluster' && !largestLinked(report)) || (s.source === 'holder' && !report.largestHolder));
  if (choice && !missing(choice)) return choice;
  if (!missing({ source: 'cluster' })) return { source: 'cluster' };
  return missing({ source: 'holder' }) ? { source: 'preset', supplyPct: QUEUE_PRESETS_PCT[0] } : { source: 'holder' };
}

export const sameRequest = (a: Asked<unknown>, amountUsd: number, x: QueueSource) =>
  a.amountUsd === amountUsd && JSON.stringify(a.x) === JSON.stringify(x);

export const answerFor = (s: ScreenState, amountUsd: number, x: QueueSource) =>
  [s.stress, s.linked].find((a) => a && sameRequest(a, amountUsd, x));

/** Крупнейший linked как источник очереди; группы нет или отчёт не пришёл — undefined. */
function linkedSource(report?: ClusterReport): QueueSource | undefined {
  const id = largestLinked(report)?.id;
  return id === undefined ? undefined : { source: 'cluster', clusterId: id };
}

/**
 * Точная котировка, которую пора запросить. Пока кластеры не пришли и не отказали, источник cluster / holder
 * не определён (id неизвестен, отчёта нет в кэше сервера) — остановленная сумма ждёт.
 */
export function dueQuote(s: ScreenState): { amountUsd: number; x: QueueSource } | undefined {
  const { x, queueReady } = model(s);
  if (!queueReady || s.settled !== s.amountUsd) return undefined;
  // Сначала выбранный источник, затем, если это не группа, — группа для вердикта.
  const due = [x, linkedSource(s.clusters.data)].find((q) => q && !answerFor(s, s.amountUsd, q));
  return due && { amountUsd: s.amountUsd, x: due };
}

/** На экране снова ввели пост или тикер с суммой открытия: ползунок возвращается на неё, план «Fix this trade» — за ним. */
export function reopened(s: ScreenState, amountUsd: number): ScreenState {
  return {
    ...s,
    amountUsd,
    explainUsd: undefined,
    // Прежний пост и его статусы убираем сразу, не дожидаясь кластеров.
    explain: undefined,
    // Остановка на другой сумме забыта; на той же — котировка, ждущая кластеров, не теряется.
    ...(s.amountUsd !== amountUsd && { settled: undefined }),
    ...(s.fixUsd !== undefined && !s.fixClosed && { fixUsd: amountUsd }),
  };
}

export function model(s: ScreenState) {
  const { token, clusters, amountUsd } = s;
  const curve = s.wider?.data ? s.wider : s.curve;
  const recurve = needsWiderCurve(s);
  const info = token.data?.rights.token;
  const decimals = info?.decimals ?? null;
  const tokenSettled = !!(token.data || token.error);
  // Отчёт, по которому уже можно считать: без decimals и пока едет широкая кривая — «ещё считаем».
  const counted = tokenSettled && !(recurve && !s.wider) ? clusters.data : undefined;
  const source = queueSource(s.choice, clusters.data);
  const linkedX = linkedSource(clusters.data);
  const x: QueueSource = source.source === 'cluster' && linkedX ? linkedX : source;

  const queueReady = source.source === 'preset' || !!clusters.data || !!clusters.error;

  // NaN — количество есть, но посчитать его нельзя: кривая на нём даёт null.
  const coins = (raw: string) => (decimals === null ? NaN : toTokens(raw, decimals));
  const linked = largestLinked(counted);
  const clusterTokens = linked ? coins(linked.tokens) : null;
  const clustersSupplyPct = counted && counted.check.status !== 'unknown'
    ? counted.clusters.filter((c) => c.kind === 'linked').reduce((sum, c) => sum + c.supplyPct, 0) : null;

  let ahead: number | null = null;                                  // X выбранной очереди
  if (source.source === 'preset') {
    if (info) ahead = info.supply === null ? NaN : (coins(info.supply) * source.supplyPct) / 100;
  } else if (source.source === 'holder') {
    if (counted?.largestHolder) ahead = coins(counted.largestHolder.tokens);
  } else ahead = clusterTokens;

  const checks: Check[] = token.data
    ? [...token.data.rights.checks, token.data.sellable, token.data.liquidity.feeCheck, token.data.liquidity.entry.check] : [];
  if (counted) checks.push(counted.check);
  // Отказ маршрута — не «ещё считаем»: проверка unknown.
  else if (clusters.error) checks.push({ id: 'clusters', status: 'unknown', title: 'Linked wallets', detail: clusters.error.message, source: '/api/clusters' });

  const curves = curve.data;
  const quoted = answerFor(s, amountUsd, x)?.data;
  const fromCurve = curves ? returnedUsd(curves, amountUsd) : null;
  // Пришла точная котировка — цифры и их время только из неё: null значит «посчитать нельзя», кривая не подставляется.
  const exit = curves && (quoted ?? {
    returnedUsd: fromCurve,
    queueUsd: ahead === null ? null : queueUsd(curves, amountUsd, ahead),
    stamp: curves.stamp,
  });
  // Вердикт от переключателя не зависит: есть крупнейший linked — только его котировка, пока её нет — кривая.
  const linkedQuote = linkedX && answerFor(s, amountUsd, linkedX)?.data;
  const judged = linkedX ? linkedQuote : quoted;
  const noMarket = s.curve.error?.code === 'NO_MARKET';
  let verdict: Verdict | undefined;
  let sellFirst: Verdict | undefined;       // без потерь на выходе и очереди: остаётся то, что от суммы не зависит
  // Очередь за группой посчитать нельзя: точная котировка отказала или кривая её не покрывает.
  let queueGap: 'refused' | 'uncovered' | undefined;
  if (tokenSettled && (curves || s.curve.error)) {
    // Для decide() null — «кластера нет». Кластер есть, но очередь не посчитать — NaN: лёд не зелёный.
    const clusterQueueUsd = clusterTokens === null ? null
      : (judged ? judged.queueUsd : curves ? queueUsd(curves, amountUsd, clusterTokens) : null) ?? NaN;
    if (Number.isNaN(clusterQueueUsd)) queueGap = judged?.queueUsd === null ? 'refused' : 'uncovered';
    const input = {
      checks,
      entryUsd: amountUsd,
      returnedUsd: judged ? judged.returnedUsd : fromCurve,
      clusterQueueUsd,
      clustersSupplyPct,
    };
    verdict = decide(input);
    sellFirst = decide({ ...input, returnedUsd: amountUsd, clusterQueueUsd: null });
  }

  const report = clusters.data && {
    ...clusters.data,
    clusters: clusters.data.clusters.map((c) => {
      const tokens = coins(c.tokens);
      return { ...c, valueUsd: curves ? sell(curves, tokens) : null };
    }),
  };

  const linkedQueueUsd = clusterTokens === null ? null
    : linkedQuote ? linkedQuote.queueUsd : curves ? queueUsd(curves, amountUsd, clusterTokens) : null;
  // Сколько вернётся пользователю, если продавец выйдет первым. Есть точная котировка за ним — из неё.
  const first = (tokens: string, quote?: StressResponse): IfFirst => (quote
    ? { usd: quote.queueUsd, stamp: quote.stamp }
    : { usd: curves ? queueUsd(curves, amountUsd, coins(tokens)) : null, stamp: curves?.stamp });
  const holder = clusters.data?.largestHolder;
  const sellers: Sellers = {
    amountUsd,
    groups: Object.fromEntries((clusters.data?.clusters ?? []).map((c) => [c.id, first(c.tokens, c.id === linked?.id ? linkedQuote : undefined)])),
    holder: holder ? first(holder.tokens, x.source === 'holder' ? answerFor(s, amountUsd, x)?.data : undefined) : undefined,
  };

  const sums: Record<Outcome, number | null> = {
    you: judged ? judged.returnedUsd : fromCurve,
    linked: linkedQueueUsd,
  };
  const outcomes: Outcome[] = linked ? ['linked', 'you'] : ['you'];
  const shown = s.outcome && outcomes.includes(s.outcome) ? s.outcome : outcomes[0]!;
  const known = outcomes.filter((o) => sums[o] !== null).sort((a, b) => sums[a]! - sums[b]!);
  const worst = known[0];
  // Пока очередь не посчитана или исход один (сравнивать не с чем), «худший случай» не называем.
  const complete = !!counted && outcomes.length > 1 && known.length === outcomes.length;

  const sellable = token.data?.sellable.status;
  // Продать нельзя или рынка нет — «No way out»; уровень в API тот же.
  const dead = noMarket || sellable === 'danger';
  // Права, продаваемость и кластеры: пока не все ok, безопасной суммы нет («не проверено — не Safe»).
  const required = (['mint', 'freeze', 'upgrade', 'sellable', 'clusters'] as const).map((id) => checks.find((c) => c.id === id)?.status);
  const safety = required.includes('danger') ? 'danger' as const
    : required.some((status) => status !== 'ok' && status !== 'warn') ? 'unknown' as const : undefined;

  const answer = {
    shown,
    sumUsd: sums[shown],
    worst: worst === undefined || !complete ? undefined : { outcome: worst, usd: sums[worst]! },
    stamp: judged ? (linkedX ? answerFor(s, amountUsd, linkedX)!.data!.stamp : exit?.stamp) : curves?.stamp,
    queueGap,
  };
  const failedClusters = !clusters.data && clusters.error ? checks.find((c) => c.id === 'clusters') : undefined;

  const all = risks(s, curves, counted, failedClusters,
    linkedQueueUsd === null ? null : (1 - linkedQueueUsd / amountUsd) * 100);

  return {
    answer, dead, safety,
    risks: all.slice(0, 5),
    rows: rows(s, curves, counted, all, linkedQueueUsd),
    info, decimals, tokenSettled, source, x, queueReady, recurve, curves, exit, verdict, counted, report, sellers, noMarket,
    quoted: quoted !== undefined,
    // Стоимость групп ещё неоткуда взять: нет прав, нет кривой или едет широкая.
    valueLoading: !tokenSettled || (!curve.data && !curve.error) || (recurve && !s.wider),
    // Всё, что ползунок показывает о сумме: те же уровень и проверки, что наверху.
    slider: {
      // До ответа о правах сумму не называем безопасной: проверок ещё нет.
      curves: noMarket ? null : tokenSettled ? curves : undefined,
      verdict,
      sellFirst,
      returnedUsd: exit?.returnedUsd ?? null,
      dead,
      safety,
    },
  };
}
