// Сборка экрана токена: из ответов маршрутов — то, что получают блоки. Без сети и React.
import { buy, depthUsd, sell } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT, CRACKING_LOSS_PCT, CRACKING_QUEUE_LOSS_PCT, QUEUE_PRESETS_PCT } from '../../lib/thresholds.ts';
import { decide } from '../../lib/verdict.ts';
import type { Remote } from '../load';
import type { Post } from '../post-memo';
import { lossLevel, queueLevel, shareOf, withShare } from '../ink/pen.ts';
import { NO_QUEUE_QUOTE, NO_SELL_ROUTE, sellsFirst, usdSmall } from '../ui';
import type {
  Check, Cluster, ClusterReport, CurveResponse, Curves, ExplainResponse, QueueSource, SimulateResponse, StressResponse, TokenResponse, Verdict,
} from '../../src/contracts';
import { type Exit, exitOf, exitUsd, noSafeAmount, proven, safetyOf } from '../safe';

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
  moving?: boolean;                         // сумму меняют, остановки ещё не было: котировок нет (AC-4)
  fixUsd?: number;                          // «Fix this trade» открыт: сумма плана, за ползунком — после остановки (AC-4)
  fixClosed?: boolean;                      // панель закрыта: скрыта, сумма плана не обновляется
  stress?: Asked<StressResponse>;           // котировка выбранного источника, если он не базовый
  base?: Asked<StressResponse>;             // котировка базового источника: по ней вердикт при любом выборе
  proof?: Asked<SimulateResponse & { at: string }>;
  explainUsd?: number;                      // сумма, для которой попросили объяснение кнопкой
  explain?: Remote<ExplainResponse> & { amountUsd: number; post?: Post };
}

/** Сколько вернётся, если продавец выйдет первым. */
interface Sellers { groups: Record<string, Exit>; holder?: Exit }

/** Сумма за продажей `tokens` монет. */
export type Sale = Exit & { tokens: number };

/** Четыре исхода (ADR-0027) и доля выпуска (SPEC §6.3). */
export type OutcomeId = 'you' | 'linked' | 'holder' | 'all' | (typeof QUEUE_PRESETS_PCT)[number];

/** Почему сумму посчитать нельзя: одни слова у экрана токена и у карты кошельков. */
export const NO_DECIMALS = 'Token decimals are unknown, so coin amounts cannot be converted.';
export const OUT_OF_RANGE = 'This amount is outside the measured range.';

export const outcomeName = (id: OutcomeId) =>
  typeof id === 'number' ? `${id}% of supply sells`
    : { you: 'You sell first', linked: 'Linked wallets sell first', holder: 'Largest holder sells first', all: 'All big sellers sell first' }[id];
/**
 * Кошельки проверены не все: сумма за найденными — «under $924», и имя с долей рядом с ней переносится на телефоне и сдвигает всё ниже.
 * Долю найденных говорит фраза. «All» не пишем: проверены не все.
 */
const FOUND = { linked: 'Linked wallets sell', all: 'Big sellers sell' };

export type Tone = 'bad' | 'warn' | 'unknown' | 'ok';

const TONES = { danger: 'bad', warn: 'warn', unknown: 'unknown', ok: 'ok' } as const;
const ORDER: Tone[] = ['bad', 'warn', 'unknown', 'ok'];

/** Чем кончились проверки строк Holders и Pool: худшая из причин. Пока не все источники строки ответили, «ok» не бывает. */
function rows(
  { token, curve, amountUsd, holding }: ScreenState, curves: Curves | undefined, counted: ClusterReport | undefined, linkedQueueUsd: number | null,
): Record<'holders' | 'money', { tone: Tone }> {
  const { data } = token;
  let holders: Tone = 'unknown';
  if (counted && counted.check.status !== 'unknown') {
    const linked = counted.clusters.filter((c) => c.kind === 'linked');
    const heavy = linked.reduce((sum, c) => sum + c.supplyPct, 0) >= CRACKING_CLUSTER_SUPPLY_PCT
      || (linkedQueueUsd !== null && (1 - linkedQueueUsd / amountUsd) * 100 >= CRACKING_QUEUE_LOSS_PCT);
    if (!linked.length) holders = 'ok';
    else holders = heavy ? 'bad' : 'warn';
  }
  const money: Tone[] = [];
  if (curve.error) money.push(curve.error.code === 'NO_MARKET' ? 'bad' : 'unknown');
  if (curves) {
    const depth = depthUsd(curves, 10);
    money.push(depth !== null && depth < amountUsd ? 'bad' : 'ok');
  }
  // Момент входа — про покупку: в «Holding» он ни при чём.
  const checks = data ? [data.lp, data.volume, data.liquidity.feeCheck, holding === undefined ? data.liquidity.entry.check : undefined] : [];
  for (const c of checks) if (c) money.push(TONES[c.status]);
  if (!data || !curves) money.push('unknown');
  return { holders: { tone: holders }, money: { tone: ORDER.find((tone) => money.includes(tone))! } };
}

export const toTokens = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;
export const largestLinked = (report?: ClusterReport): Cluster | undefined => report?.clusters.find((c) => c.kind === 'linked');
/** Группа, которая всё продала, раньше тебя уже не продаст: она не исход и не источник очереди. */
export const holds = (c: Cluster) => BigInt(c.tokens) > 0n;

/** Доля выпуска у связанных кошельков; null — проверить не удалось. */
export const linkedPct = ({ check, clusters }: ClusterReport) => (check.status === 'unknown' ? null
  : clusters.filter((c) => c.kind === 'linked').reduce((sum, c) => sum + c.supplyPct, 0));

/** Крупнейший держатель, если его нет ни в одной группе. */
function outsideHolder(report: ClusterReport) {
  const holder = report.largestHolder;
  return holder && !report.clusters.some((c) => c.wallets.includes(holder.address)) ? holder : undefined;
}

/** Все, кто может продать раньше (ADR-0027): каждая группа и крупнейший держатель вне их. Та же сумма, что в /api/curve. */
export const sellers = (report: ClusterReport) => {
  const outside = outsideHolder(report);
  return [...report.clusters.filter(holds), ...(outside ? [outside] : [])];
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
 * и он же уходит в /api/stress за «You sell first» и «All big sellers», у которых своего источника нет.
 */
function baseSource(report?: ClusterReport): QueueSource {
  const linked = largestLinked(report);
  if (linked && holds(linked)) return { source: 'cluster', clusterId: linked.id };
  return report?.largestHolder ? { source: 'holder' } : { source: 'preset', supplyPct: QUEUE_PRESETS_PCT[2] };
}

function sourceOf(id: OutcomeId, report?: ClusterReport): QueueSource {
  if (typeof id === 'number') return { source: 'preset', supplyPct: id };
  return id === 'holder' ? { source: 'holder' } : baseSource(report);
}

/** Кривая пришла, а суммы покупки на ней нет: ответ даст только точная котировка. */
export function offCurve({ holding, curve, wider, amountUsd }: ScreenState): boolean {
  const curves = wider?.data ?? curve.data;
  return holding === undefined && !curve.error && !!curves && buy(curves, amountUsd) === null;
}

/** Суммы на кривой нет, а котировка источника ещё не пришла и не отказала. Только для экрана, который её просит (dueQuote). */
export function awaitsQuote(s: ScreenState, x: QueueSource): boolean {
  const asked = answerFor(s, s.amountUsd, x);
  return offCurve(s) && !asked?.data && !asked?.error;
}

/**
 * Точная котировка, которую пора запросить: ползунок остановили, или на кривой нет суммы, с которой открыли. Пока
 * кластеры не пришли и не отказали, источник cluster / holder не определён (id неизвестен, отчёта нет в кэше
 * сервера) — сумма ждёт.
 */
export function dueQuote(s: ScreenState): { amountUsd: number; x: QueueSource } | undefined {
  const { x, base, queueReady } = model(s);
  const still = s.settled === s.amountUsd || (!s.moving && offCurve(s));
  if (s.holding !== undefined || s.curve.error || !queueReady || !still) return undefined;
  // Сначала выбранный источник, затем базовый — для вердикта.
  const due = [x, ...(s.clusters.data || s.clusters.error ? [base] : [])].find((q) => !answerFor(s, s.amountUsd, q));
  return due && { amountUsd: s.amountUsd, x: due };
}

/** На экране снова ввели пост или тикер с суммой открытия: ползунок возвращается на неё, план «Fix this trade» — за ним. */
export function reopened(s: ScreenState, amountUsd: number): ScreenState {
  return {
    ...s,
    amountUsd,
    moving: undefined,
    holding: undefined,
    explainUsd: undefined,
    // Прежний пост и его статусы убираем сразу, не дожидаясь кластеров.
    explain: undefined,
    // Остановка на другой сумме забыта; на той же — котировка, ждущая кластеров, не теряется.
    ...(s.amountUsd !== amountUsd && { settled: undefined }),
    ...(s.fixUsd !== undefined && !s.fixClosed && { fixUsd: amountUsd }),
  };
}

/**
 * Уровень исхода для жеста (DESIGN.md «Принцип»): свой выход `own` — по потере, исход за чужими продажами — по порогам
 * очереди и не мягче своего: меньшая потеря не хуже большей.
 */
export function outcomeLevel(amountUsd: number, back: number, own: number | null, othersFirst: boolean): Verdict['level'] {
  const level = own === null ? 'solid' : lossLevel(amountUsd, own);
  return othersFirst ? queueLevel(amountUsd, back, level) : level;
}

export function model(s: ScreenState) {
  const { token, clusters, holding } = s;
  const curve = s.wider?.data ? s.wider : s.curve;
  // От чего считается потеря: сумма покупки, а в «Holding» — монеты по середине между ценой покупки и продажи (A-46).
  const bid = curve.data?.sell[0];
  const ask = curve.data?.buy[0];
  const midUsd = bid && ask ? Math.sqrt((ask.usd / ask.tokens) * (bid.usd / bid.tokens)) : null;
  /** Сколько монеты стоят на бумаге, а не сколько за них дадут. null — цены нет. */
  const paperUsd = (tokens: number) => midUsd && tokens * midUsd;
  const worthUsd = holding === undefined ? s.amountUsd : paperUsd(holding);
  const amountUsd = worthUsd ?? 0;          // только для расчётов ниже: decide() на нуле говорит «не посчитать»
  const recurve = needsWiderCurve(s);
  const info = token.data?.rights.token;
  const decimals = info?.decimals ?? null;
  const tokenSettled = !!(token.data || token.error);
  // Отчёт, по которому уже можно считать: без decimals и пока едет широкая кривая — «ещё считаем».
  const counted = tokenSettled && !(recurve && !s.wider) ? clusters.data : undefined;
  // NaN — количество есть, но посчитать его нельзя: кривая на нём даёт null.
  const coins = (raw: string) => (decimals === null ? NaN : toTokens(raw, decimals));
  const largest = largestLinked(counted);
  const linked = largest && holds(largest) ? largest : undefined;
  const clusterTokens = linked ? coins(linked.tokens) : null;
  const clustersSupplyPct = counted ? linkedPct(counted) : null;

  // Кошельки проверены не до конца: за «linked» и «all» продавцов не меньше найденных, и сумма за найденными — предел сверху.
  const partial = counted?.check.status === 'unknown';
  const uncounted = (id: OutcomeId) => partial && (id === 'linked' || id === 'all');
  // Крупная доля создателя: рядом с ней «Safe» верно, только если продать раньше него.
  const creator = counted?.clusters.find((c) => c.kind === 'creator' && c.supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT);
  // Кроме создателя продавать некому: «all» — о нём одном, и назван он, а не «all big sellers».
  const creatorAlone = !!creator && !partial && sellers(counted!).every((seller) => seller === creator);
  // Исходы, у которых есть продавцы: группы нет — её исхода нет; держатель внутри группы — его исхода нет.
  const found: OutcomeId[] = [
    'you',
    ...(linked || partial ? ['linked' as const] : []),
    ...(counted && outsideHolder(counted) ? ['holder' as const] : []),
    ...(counted && (partial || creatorAlone || sellers(counted).length > 1) ? ['all' as const] : []),
  ];
  const initial: OutcomeId = linked && !partial ? 'linked' : 'you';
  // Никого из продавцов не нашли, а проверили не всех: сказать об исходе нечего, выбрать его нельзя.
  const missing = (id: OutcomeId) => uncounted(id) && !(id === 'linked' ? linked : sellers(counted!).length);
  const shown = s.outcome !== undefined && (typeof s.outcome === 'number' || (found.includes(s.outcome) && !missing(s.outcome))) ? s.outcome : initial;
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
  // Точная котировка — про покупку на сумму: держателю она не годится. Пул не ответил — не показываем ни одной суммы.
  const quoteFor = (source: QueueSource) => (holding === undefined && !s.curve.error ? answerFor(s, amountUsd, source)?.data : undefined);
  /**
   * Сумма набора продавцов из точной котировки: никого — базовая, один — его. Нет её — считает кривая; у нескольких
   * продавцов своей котировки не бывает. usd: null — посчитать нельзя, кривая не подставляется.
   */
  const quoted = (who: QueueSource[]) => {
    const quote = who.length > 1 ? undefined : quoteFor(who[0] ?? base);
    return quote && { usd: who.length ? quote.queueUsd : quote.returnedUsd, stamp: quote.stamp };
  };
  const afterOthers = (tokens: number) => (curves ? exitUsd(curves, amountUsd, tokens, holding) : null);
  const tvlUsd = token.data?.liquidity.tvlUsd ?? 0;
  const back = (tokens: number, quote?: { usd: number | null }, more?: boolean): Exit => (
    curves ? exitOf(curves, amountUsd, tokens, tvlUsd, { holding, quote, more }) : { usd: quote?.usd ?? null }
  );
  // Вердикт от переключателя не зависит: только базовая котировка, пока её нет — кривая.
  const judged = quoteFor(base);
  const noMarket = s.curve.error?.code === 'NO_MARKET';
  let verdict: Verdict | undefined;
  let sellFirst: Verdict | undefined;       // без потерь на выходе и очереди: остаётся то, что от суммы не зависит
  // Очередь за группой посчитать нельзя: точная котировка отказала или кривая её не покрывает.
  let queueGap: 'refused' | 'uncovered' | undefined;
  if (tokenSettled && (curves || s.curve.error)) {
    // Для decide() null — «кластера нет». Кластер есть, но очередь не посчитать — NaN: лёд не зелёный. Найденная часть
    // группы вердикт не смягчает: потеря не меньше её. Не посчитать и её — причиной останется сама проверка.
    const queue = clusterTokens === null ? undefined : back(clusterTokens, quoted([base]));
    const clusterQueueUsd = !queue ? null : proven(queue, amountUsd, CRACKING_QUEUE_LOSS_PCT) ?? (partial ? null : NaN);
    const own = judged ? { usd: judged.returnedUsd } : back(0);
    // Без decimals причина другая, её называет answer.reason.
    if (holding === undefined && Number.isNaN(clusterQueueUsd) && decimals !== null) queueGap = judged?.queueUsd === null ? 'refused' : 'uncovered';
    const input = {
      checks,
      entryUsd: amountUsd,
      returnedUsd: proven(own, amountUsd, CRACKING_LOSS_PCT),
      clusterQueueUsd,
      clustersSupplyPct,
    };
    verdict = decide(input, { returned: own.atMost, queue: queue?.atMost });
    // Тексты decide() про выход говорят о покупке, которой здесь нет.
    if (holding !== undefined && verdict.reason.checkId === 'exit' && verdict.reason.lossUsd !== null) {
      verdict = { ...verdict, reason: { ...verdict.reason, text: `If you sell now, you lose ${own.atMost ? 'at least ' : ''}${usdSmall(verdict.reason.lossUsd)} of your ${usdSmall(amountUsd)}` } };
    }
    sellFirst = decide({ ...input, returnedUsd: amountUsd, clusterQueueUsd: null });
  }

  /** X — сколько монет продано до вас; NaN — продавцы есть, а количество неизвестно. */
  const ahead = (id: OutcomeId): number => {
    if (id === 'you') return 0;
    if (missing(id)) return NaN;
    if (typeof id === 'number') return info?.supply == null ? NaN : (coins(info.supply) * id) / 100;
    if (id === 'linked') return clusterTokens!;
    return coins(id === 'holder' ? counted!.largestHolder!.tokens : rawSum(sellers(counted!)));
  };
  /** Доля выпуска у продавцов исхода — у тех же, чьи монеты в `ahead`. */
  const sold = (id: OutcomeId) => {
    if (typeof id === 'number' || id === 'you' || missing(id)) return undefined;
    const who = id === 'linked' ? [linked!] : id === 'holder' ? [counted!.largestHolder!] : sellers(counted!);
    return shareOf(who.reduce((sum, { supplyPct }) => sum + supplyPct, 0), uncounted(id));
  };
  const sale = (id: OutcomeId) => {
    const tokens = ahead(id);
    const quote = id === 'all' || missing(id) ? undefined : quoted(id === 'you' ? [] : [sourceOf(id, clusters.data)]);
    const sum = back(tokens, quote, uncounted(id));
    const first = id === 'all' && creatorAlone ? sellsFirst('creator').replace(/^the/, 'The') : outcomeName(id);
    const share = sold(id);
    const name = uncounted(id) && !missing(id) ? FOUND[id as keyof typeof FOUND]
      : share ? withShare(first.replace(/ first$/, ''), share) : first;
    return { id, name, share, tokens, ...sum, quoted: !!quote && !sum.atMost };
  };
  const sales = (typeof shown === 'number' ? [...found, shown] : found).map(sale);
  // «1% of supply sells» стоит в списке, даже когда не выбрана; каждая группа — в строке Holders и на карте кошельков.
  const known: Sale[] = [
    ...sales, sale(QUEUE_PRESETS_PCT[2]),
    ...(counted?.clusters ?? []).map((c) => ({ tokens: coins(c.tokens), ...back(coins(c.tokens), quoted([{ source: 'cluster', clusterId: c.id }])) })),
  ];
  /**
   * Предел за `tokens` не выше суммы за меньшей продажей на том же экране (ADR-0037): `beside` — ещё одна, которой нет в
   * отчёте. Точную сумму не меняем. Меньшая продажа уже даёт $0 — и за большей ровно $0, а не «under $0». Суммы нет,
   * потому что продажа за сеткой, — предел даёт меньшая продажа с суммой; нет такой — суммы так и нет.
   */
  const capped = <T extends Exit>(sum: T, tokens: number, beside: Sale[] = []): T => {
    // На сетке суммы нет только из-за отказа котировки: там предел не пишем.
    if (!sum.atMost && (sum.usd !== null || !curves || afterOthers(tokens) !== null)) return sum;
    // Свой выход без чужих продаж (tokens = 0) — не «меньшая продажа»: он о продавцах ничего не говорит.
    const smaller = [...known, ...beside].flatMap((o) => (o.usd !== null && o.tokens > 0 && o.tokens <= tokens ? [o.usd] : []));
    const usd = Math.min(sum.usd ?? Infinity, ...smaller);
    return usd === Infinity ? sum : { ...sum, usd, atMost: usd > 0 };
  };
  // Выбранный исход без суммы ждёт свою котировку; у «all» своей котировки нет. Отказала — предел, как у невыбранного.
  const bounded = (o: ReturnType<typeof sale>) => (o.id === shown && o.id !== 'all' && o.usd === null && awaitsQuote(s, x) ? o : capped(o, o.tokens));
  const outcome = (id: OutcomeId) => bounded(sale(id));
  const outcomes = sales.map(bounded);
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
  const first = (tokens: string, source: QueueSource) => capped(back(coins(tokens), quoted([source])), coins(tokens));
  const holder = clusters.data?.largestHolder;
  const sellersFirst: Sellers = {
    groups: Object.fromEntries((clusters.data?.clusters ?? []).map((c) => [c.id, first(c.tokens, { source: 'cluster', clusterId: c.id })])),
    holder: holder ? first(holder.tokens, { source: 'holder' }) : undefined,
  };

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
  // Ни одну сумму не называем безопасной: линейка и план говорят об этом одно и то же.
  const refused = noSafeAmount(safetyOf(checks), sellFirst);
  /** Предел линейки: 0 — безопасной суммы нет, null — не проверено, undefined — ещё считаем. */
  let safeUpTo: number | null | undefined;
  if (tokenSettled && refused && !refused.unknown) safeUpTo = 0;
  else if (s.curve.error) safeUpTo = null;
  else if (curves && tokenSettled && (counted || clusters.error)) safeUpTo = refused ? null : curves.iceHoldsUsd ?? 0;
  const ownUsd = outcomes.find((o) => o.id === 'you')!.usd;

  const answer = {
    shown: unsellable ? undefined : shown,
    share: chosen.share,
    /** Кого называет фраза после «before you bought». null — связанная группа с долей 0%: о ней молчим. */
    named: shown === 'linked' && !chosen.share ? null : shown,
    sumUsd: unsellable ? 0 : chosen.usd,
    atMost: !unsellable && chosen.atMost,
    reason: unsellable ? undefined : reason,
    estimate: !unsellable && shown === 'all',
    queueGap: unsellable ? undefined : queueGap,
    analysedOnly: !holder?.scannedAt, // без полного обхода держатель — только среди разобранных (ADR-0024)
  };

  return {
    answer, dead, unsellable,
    rows: rows({ ...s, amountUsd }, curves, counted, linkedQueueUsd),
    /** null — монеты на руках, а цены нет: кривая в пути или отказала. Это не ноль. */
    amountUsd: worthUsd,
    info, decimals, tokenSettled, x, base, queueReady, recurve, curves, tvlUsd, quoted, capped, outcomes, outcome, verdict, counted, partial, report, noMarket,
    sellers: unsellable ? undefined : sellersFirst,
    creator, creatorAlone,
    // Стоимость групп ещё неоткуда взять: нет прав, нет кривой или едет широкая.
    valueLoading: !tokenSettled || (!curve.data && !curve.error) || (recurve && !s.wider),
    ownUsd,
    /** Цена на бумаге — одна у монет на руках, у крупнейшей группы и у каждого продавца на карте. */
    paperUsd, groupPaperUsd: clusterTokens && paperUsd(clusterTokens),
    /** Сумма по кривой за продавцом `x`: её и сверит симуляция. null — не посчитать или показывать нельзя. */
    formulaUsd: unsellable || !queueReady || (x.source !== 'preset' && !counted) ? null
      : afterOthers(ahead(x.source === 'preset' ? x.supplyPct : x.source === 'cluster' ? 'linked' : 'holder')),
    refused, safeUpTo,
  };
}
