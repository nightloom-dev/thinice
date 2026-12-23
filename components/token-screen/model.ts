// Сборка экрана токена: из ответов маршрутов — то, что получают блоки. Без сети и React.
import { queueUsd, returnedUsd, sell } from '../../lib/curve.ts';
import { QUEUE_PRESETS_PCT } from '../../lib/thresholds.ts';
import { decide } from '../../lib/verdict.ts';
import type { Remote } from '../load';
import type { Post } from '../post-memo';
import type {
  Check, Cluster, ClusterReport, CurveResponse, ExplainResponse, QueueSource, SimulateResponse, StressResponse, TokenResponse, Verdict,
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
  settled?: number;                         // сумма, на которой ползунок остановили
  fixUsd?: number;                          // «Fix this trade» открыт: сумма плана, за ползунком — после остановки (AC-4)
  stress?: Asked<StressResponse>;           // котировка очереди preset / holder
  linked?: Asked<StressResponse>;           // котировка за крупнейшим linked: по ней вердикт при любом выборе
  proof?: Asked<SimulateResponse & { at: string }>;
  explainUsd?: number;                      // сумма, для которой попросили объяснение кнопкой
  explain?: Remote<ExplainResponse> & { amountUsd: number; post?: Post };
  share?: Remote<{ id: string }>;           // запрос /api/verdict: пусто — в пути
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
    // Остановка на другой сумме забыта; на той же — котировка, ждущая кластеров, не теряется.
    ...(s.amountUsd !== amountUsd && { settled: undefined }),
    ...(s.fixUsd !== undefined && { fixUsd: amountUsd }),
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
  let verdict: Verdict | undefined;
  // Очередь за группой посчитать нельзя: точная котировка отказала или кривая её не покрывает.
  let queueGap: 'refused' | 'uncovered' | undefined;
  if (tokenSettled && (curves || s.curve.error)) {
    // Для decide() null — «кластера нет». Кластер есть, но очередь не посчитать — NaN: лёд не зелёный.
    const clusterQueueUsd = clusterTokens === null ? null
      : (judged ? judged.queueUsd : curves ? queueUsd(curves, amountUsd, clusterTokens) : null) ?? NaN;
    if (Number.isNaN(clusterQueueUsd)) queueGap = judged?.queueUsd === null ? 'refused' : 'uncovered';
    verdict = decide({
      checks,
      entryUsd: amountUsd,
      returnedUsd: judged ? judged.returnedUsd : fromCurve,
      clusterQueueUsd,
      clustersSupplyPct,
    });
  }

  const noMarket = s.curve.error?.code === 'NO_MARKET';
  const report = clusters.data && {
    ...clusters.data,
    clusters: clusters.data.clusters.map((c) => {
      const tokens = coins(c.tokens);
      return { ...c, valueUsd: curves ? sell(curves, tokens) : null };
    }),
  };

  return {
    info, decimals, tokenSettled, source, x, queueReady, recurve, curves, exit, verdict, counted, report, noMarket,
    quoted: quoted !== undefined,
    // Стоимость групп ещё неоткуда взять: нет прав, нет кривой или едет широкая.
    valueLoading: !tokenSettled || (!curve.data && !curve.error) || (recurve && !s.wider),
    // Всё, что ползунок показывает о сумме: те же цифры и вердикт, что наверху.
    slider: {
      // До ответа о правах лёд не рисуем: без проверок он был бы треснувшим.
      curves: noMarket ? null : tokenSettled ? curves : undefined,
      verdict,
      returnedUsd: exit?.returnedUsd ?? null,
      stamp: exit?.stamp,
      quoted: quoted !== undefined,
      queueGap,
    },
  };
}
