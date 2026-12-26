// Экран токена (DESIGN.md «Trade», ADR-0031): фраза и исходы, график, линейка с кнопками, пост, факты.
// Данные приходят аргументом, считает model(). Своё — только то, что открыто, и выбранное событие мира.
import { useEffect, useRef, useState } from 'react';
import { buy, priceDropPct } from '../../lib/curve';
import { SCREEN_STALE_MS, SUI_DROP_PCT } from '../../lib/thresholds';
import { Claims, Tweet } from '../claims';
import { Facts } from '../facts';
import { short } from '../facts/parts.tsx';
import { sinks } from '../facts/pool.tsx';
import { REASON_NAMES } from '../figures';
import { lastStep, WhatIfChart } from '../ink/chart.tsx';
import { Button, Pick, Triangle } from '../ink/forms.tsx';
import { EventList, NOT_CHECKED, ScenarioList, type Scenario } from '../ink/lists.tsx';
import { backText, cx, iceOf, inPen, percent, roundUsd, type Share, sharePct, usd, usdSmall, withTheirs } from '../ink/pen.ts';
import { AmountRuler } from '../ink/ruler.tsx';
import { Notice, Sum, Verdict } from '../ink/text.tsx';
import { hours } from '../ink/time.tsx';
import { Writing } from '../ink/writing.tsx';
import { TokenCard } from '../snapshot/dialog';
import { FixTrade } from '../swap';
import { DEFAULT_LIMITS } from '../swap/view';
import { useOpened } from '../top-bar/opened';
import { BADGES, DOT, mapHref, NO_QUEUE_QUOTE, outcomeText, sellsFirst } from '../ui';
import { useMove } from '../use-move';
import { Since, Watch } from '../watch';
import { addPurchase } from '../watch/checks';
import { forget, useCoins } from '../watch/store';
import type { Exit } from '../safe';
import { answerFor, awaitsQuote, holds, largestLinked, model, NO_DECIMALS, offCurve, OUT_OF_RANGE, outcomeLevel, outcomeName, type OutcomeId, type ScreenState, toTokens } from './model';
import { eventsOf, inTurn, inWords, type Plan, planText, runScenario, screenEvents, SUPPLY, toggled } from './scenario';

export interface ViewProps {
  coinType: string;
  state: ScreenState;
  ageMs?: number;                          // сколько назад пришли цены
  own?: Plan;                              // свой сценарий; нет — на графике готовый исход
  onOwn: (own: Plan | undefined) => void;
  onAmount: (amountUsd: number) => void;
  onSettled: (amountUsd: number) => void;
  onOutcome: (outcome: OutcomeId) => void;
  onHolding: (tokens: number | undefined) => void;
  onCheck: () => void;
  onFix: () => void;
  onClose: () => void;
  onExplain: () => void;
  onRetry: () => void;
}

// Перо на экране (docs/design/MOTION.md), мс. Открытие — 1,8 с: фраза, за ней линия; новый исход — 0,4 с, всё сразу. Ещё 0,1 с — запас Writing.
const penMs = { phrase: 640, chartAfter: 700, chart: 1_000, change: 300 };

const same = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
const list = new Intl.ListFormat('en');
/** События, о которых знает /api/token; остальные — продавцы из /api/clusters. */
const FROM_TOKEN = /^(sui|mint|freeze|blocked|supply-.+)$/;
/**
 * Место суммы в списке исходов: меньше — хуже. Предел «under $33» хуже точных $33 и $32: он округлён вверх, а продано за ним
 * больше. Хуже $0 не бывает.
 */
const rank = ({ usd, atMost }: Exit) => (usd === 0 ? -1 : atMost ? Math.ceil(usd!) - 1.5 : roundUsd(usd!));
/** Готовый исход как сценарий: ты продаёшь последним. */
const ready = (ids: string[]): Plan => ({ at: inTurn(ids, lastStep), sellAt: lastStep });

export function TokenView({ coinType, state, ageMs = 0, own, onOwn, onAmount, onSettled, onOutcome, onHolding, onCheck, onFix, onClose, onExplain, onRetry }: ViewProps) {
  const now = model(state);
  /** Суммы на кривой нет, котировка в пути: ответа ещё нет. Продажи закрыты — ответ есть и без неё. */
  const asks = (x: typeof now.x) => !now.unsellable && awaitsQuote(state, x);
  const m = asks(now.base) ? { ...now, verdict: undefined } : now;   // вердикт — только по базовой котировке
  const asking = asks(m.x) || asks(m.base);
  const [still, setStill] = useState(false);          // линейку или метку тянут: перо стоит
  const [opened, setOpened] = useState(false);        // ответ этой проверки уже дописан
  const move = useMove(onAmount, (value) => { setStill(false); onSettled(value); });
  const slide = useMove<Plan>(onOwn, () => setStill(false));
  const [open, setOpen] = useState<string | null>(null);
  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  const [picked, setPicked] = useState<string>();     // событие мира, выбранное среди исходов
  const [choosing, setChoosing] = useState(false);    // вместо исходов открыт список «Before you sell»
  const outs = useRef<HTMLDivElement>(null);
  const chart = useRef<HTMLDivElement>(null);
  const after = useRef<HTMLDivElement>(null);
  // Список сам по себе высокий: на широком экране подвигаем страницу, чтобы метки под графиком были видны вместе с ним.
  useEffect(() => {
    if (choosing && window.matchMedia('(min-width: 1101px)').matches) chart.current?.querySelector('.ti-tag')?.scrollIntoView({ block: 'nearest' });
  }, [choosing]);
  const { token, curve, clusters, holding, explain } = state;
  const { amountUsd, answer, verdict, dead, unsellable } = m;   // в «Holding» сумма — цена монет на руках, null — цены нет
  const buying = holding === undefined;
  const planOpen = buying && !unsellable && state.fixUsd !== undefined && !state.fixClosed;
  const failed = curve.error && !m.noMarket;
  // Кривой нет, и продажи не закрыты: сказать о сумме нечего — ни вердикта, ни графика, ни линейки.
  const noAnswer = failed && !unsellable;
  // Рынка нет — кривой тоже нет: «No way out» с причиной остаётся, а графику и линейке считать нечего.
  const noSums = noAnswer || m.noMarket;
  const limited = curve.error?.code === 'RATE_LIMITED';
  const old = ageMs >= SCREEN_STALE_MS;

  // Исходы и события мира — одно и то же: набор событий до твоей продажи.
  const all = screenEvents(token.data, m);
  const world = all.filter((e) => ['sui', 'mint', 'freeze'].includes(e.id));
  const preset = (id: OutcomeId) => eventsOf(id, all, m.base);
  // Из чего собирают свой сценарий. Доли выпуска нет, пока сам выпуск неизвестен; «blocked» — не выбор, а факт о монете.
  const offered = all.filter((e) => e.id !== 'blocked' && !(e.x?.source === 'preset' && Number.isNaN(e.tokens)));
  // Адрес называет событие, которого у монеты нет: пока отчёты едут — ждём их, потом пропускаем.
  const known = own && { ...own, at: Object.fromEntries(Object.entries(own.at).filter(([id]) => offered.some((e) => e.id === id))) };
  const sellersIn = m.tokenSettled && !!(m.counted || clusters.error);
  const waiting = !!own && !dead && !sellersIn && !same(Object.keys(own.at), Object.keys(known!.at));
  // Отчёт отказал, и событие из ссылки проверить нечем: сумма без него была бы чужой, поэтому её нет.
  const gone = own && !dead && !waiting ? Object.keys(own.at).filter((id) => !(id in known!.at)) : [];
  const lost = clusters.error && gone.some((id) => !FROM_TOKEN.test(id)) ? 'Linked wallets from this link were not checked.'
    : token.error && gone.some((id) => FROM_TOKEN.test(id)) ? 'Events from this link were not checked.' : undefined;
  const mine = dead ? undefined : waiting ? own : known;
  const event = mine ? undefined : world.find((e) => e.id === picked)?.id;
  const custom = !!mine || !!event;          // сумму считает сценарий, а не готовый исход

  // Продать нельзя — исходов нет: продажи закрыты с самого начала.
  const plan = unsellable ? ready(['blocked']) : mine ?? ready(event ? [event] : preset(answer.shown!));
  const ids = Object.keys(plan.at);
  const events = all.filter((e) => plan.at[e.id]! <= plan.sellAt);   // что случится до твоей продажи
  // Готовый исход при неполной проверке: продавцов может быть больше найденных. Свой сценарий — только о тех, кого в нём назвали.
  const uncounted = m.partial && !custom && (answer.shown === 'linked' || answer.shown === 'all');
  const run = ({ at, sellAt }: Plan, more?: boolean) => (m.curves && verdict && amountUsd !== null
    ? runScenario({ curves: m.curves, amountUsd, holding, events: all, at, sellAt, quoted: m.quoted, capped: m.capped, tvlUsd: m.tvlUsd, more }) : undefined);
  const counted = waiting || lost ? undefined : run(plan, uncounted);
  const scenario = counted && (custom || unsellable ? counted : { ...counted, exitUsd: answer.sumUsd, atMost: !!answer.atMost });
  const sum = unsellable ? 0 : custom ? scenario?.exitUsd ?? null : answer.sumUsd;
  const atMost = sum !== null && !!(custom ? scenario?.atMost : answer.atMost);

  const toggle = (id: string) => onOwn(toggled(plan, id));
  /** Кнопка, которую нажали, исчезает вместе со списком: фокус остаётся на этом месте. */
  const choose = (on: boolean) => {
    outs.current?.focus();
    setChoosing(on);
    if (on) onOwn(plan);
  };

  // Кривая или котировка в пути — строка пустая; отказала или посчитать нечем — «Not checked».
  const back = (sum?: Exit) => (sum?.usd == null ? ((m.curves || curve.error) && !asking ? null : undefined) : sum.atMost ? backText(sum.usd, true) : sum.usd);
  const inWorld = (id: string) => { const then = run(ready([id])); return then && { usd: then.exitUsd, atMost: then.atMost }; };
  const share = token.data || token.error ? m.outcome(SUPPLY) : undefined;
  const outcomes: (Scenario<string | number> & { ids: string[]; sum?: Exit; share?: Share })[] = [
    ...m.outcomes.filter((o) => typeof o.id !== 'number').map((o) => ({ id: o.id, label: o.name, sum: o, share: o.share, back: back(o),
      // Найденная часть группы — свой сценарий, а не строка «Not checked».
      ids: m.partial && (o.id === 'linked' || o.id === 'all') ? [o.id] : preset(o.id) })),
    // Продавцы в пути — их строки уже стоят; отчёта не будет — «Not checked».
    ...(m.counted ? [] : (['linked', 'holder', 'all'] as const).map((id) => ({ id, label: outcomeName(id), back: clusters.error ? null : undefined, ids: [id] }))),
    { id: SUPPLY, label: outcomeName(SUPPLY), sum: share, back: share && back(share), ids: preset(SUPPLY) },
    // SUI — вторая монета почти любого пула: до ответа о монете строка тоже стоит.
    ...(token.data ? world.map((e) => { const then = inWorld(e.id); return { id: e.id, label: e.title, sum: then, back: back(then), ids: [e.id] }; })
      : [{ id: 'sui', label: `SUI falls ${SUI_DROP_PCT}%`, back: token.error ? null : undefined, ids: ['sui'] }]),
  ];
  // Свой сценарий совпал с готовым исходом — отмечен этот исход. Сравниваем то, что до твоей продажи: сумму решает оно.
  const value = waiting || lost ? undefined : custom ? outcomes.find((o) => same(o.ids, events.map((e) => e.id)))?.id : answer.shown;
  const pick = (id: string | number) => {
    if (own) onOwn(undefined);
    if (world.some((e) => e.id === id)) return setPicked(String(id));
    setPicked(undefined);
    onOutcome(id as OutcomeId);
  };

  // При переключении на руках столько, сколько купили в этом браузере, а без покупки — сколько купили бы на эту сумму.
  const kept = useCoins()?.find((coin) => coin.coinType === coinType);
  const bought = m.curves && m.decimals !== null ? (kept?.boughtAt && kept.tokens) || buy(m.curves, state.amountUsd) : null;
  const symbol = m.info?.symbol || coinType.split('::').at(-1)!;
  const long = !buying || symbol.length > 5;      // с двумя треугольниками шесть букв крупным кеглем в строку не входят
  const coin = (
    <>
      {/* Выбора ещё нет, но место под его треугольник занято: с ним «Buying DEEP» на телефоне — уже две строки. Мышь слово не замечает: менять нечего. */}
      {buying && bought === null ? <span className="ti-pick" style={{ pointerEvents: 'none' }}>Buying<span style={{ visibility: 'hidden' }}><Triangle /></span></span> : (
        <Pick label="Buying or holding" value={buying ? 'buying' : 'holding'} options={[{ id: 'buying', label: 'Buying' }, { id: 'holding', label: 'Holding' }]}
          onChange={(id) => onHolding(id === 'holding' ? bought! : undefined)} />
      )}{' '}
      <span className="ti-pick ti-pick-coin">
        {symbol}<Triangle />
        <button type="button" aria-label="Check another token" onClick={() => document.querySelector<HTMLElement>('.ti-topbar input')?.focus()} />
      </span>
    </>
  );
  const title = <>{coin}<br />{buying ? 'for' : 'worth'}</>;
  const watch = (usd: number, tokens?: number) => <Watch coinType={coinType} symbol={symbol} amountUsd={usd} tokens={tokens} reports={state} />;
  // У монет на руках сумма — их цена: другая сумма — другое число монет. При открытом плане сумму не правят.
  const edit = planOpen ? undefined : buying ? move : amountUsd ? (value: number) => onHolding((holding * value) / amountUsd) : undefined;

  const gap = answer.queueGap && (answer.queueGap === 'refused' ? NO_QUEUE_QUOTE
    : 'What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.');
  /** Чьими словами назвать исход во фразе и в «Worst case»: «all» из одного создателя — это он. */
  const seller = (id: OutcomeId) => (id === 'all' && m.creatorAlone ? 'creator' : id);
  // Связанная группа с долей 0% и в своём сценарии во фразу не идёт.
  const empty = new Set(m.counted?.clusters.filter((c) => c.kind === 'linked' && !c.supplyPct).map((c) => c.id));
  const told = inWords(events.filter((e) => !empty.has(e.id)));
  const story = unsellable ? 'because sales are blocked'
    : custom && told.length ? `if ${list.format([...(buying ? ['price returns to where it was before you bought'] : []), ...told])}`
      : withTheirs(outcomeText(custom ? (events.length ? null : 'you') : answer.named && seller(answer.named), answer.analysedOnly, !buying), custom ? undefined : answer.share).replace(/^If/, 'if');
  // «Order» считает по тому же сценарию. Сумма фразы — про state.amountUsd: план на другую сумму берёт свою из кривой.
  // Продавцов из ссылки не проверить — «Not checked» и там; null — ещё считаем.
  const order = scenario || lost ? {
    tokens: scenario?.soldBefore ?? NaN, kept: scenario?.kept ?? 1, backUsd: state.fixUsd === state.amountUsd ? sum : undefined,
    atMost, tvlUsd: m.tvlUsd, more: uncounted,
    story: story.replace(/ and you sell first$/, ''),
  } : null;
  const othersFirst = events.some((e) => e.kind === 'sell');
  const gesture = sum === null || amountUsd === null || !verdict ? undefined
    : unsellable ? 'through' : iceOf(outcomeLevel(amountUsd, sum, othersFirst ? m.ownUsd : sum, othersFirst), verdict.level !== 'solid' || atMost);
  useOpened({
    what: buying ? 'Buying' : 'Holding', text: amountUsd === null ? symbol : `${symbol} for ${usdSmall(amountUsd)}`, back: gesture && (atMost ? backText(sum!, true) : sum!),
    coin: buying && amountUsd !== null ? { coinType, symbol, amountUsd } : undefined, own: custom,
  });

  // Монеты на руках без цены: ждём её или рынка нет — суммы в фразе нет, спросили и не узнали — «Not checked».
  const asked = amountUsd === null ? (failed || m.curves ? <>{title} {NOT_CHECKED}</> : coin)
    : <>{title} {edit ? <Sum value={amountUsd} onChange={edit}>{usdSmall(amountUsd)}</Sum> : usdSmall(amountUsd)}</>;
  const said = (say: string, reason: string | undefined) => <Verdict title={asked} say={say} reason={reason} />;
  // Чего ждём на самом деле: монета с пулами, потом держатели, последней — кривая, по ней считаем продажу.
  const [loading, meanwhile] = !m.tokenSettled ? ['reading the pool', 'Pool depth first, then the wallets.'] as const
    : clusters.data || clusters.error ? ['selling it on paper', 'Every way it can go, one after another.'] as const
      : ['reading the holders', 'Looking for linked wallets.'] as const;
  // Черта под фразой: сколько ответов пришло, а не сколько прошло времени.
  const got = [token, clusters, curve, state.base].filter((answer) => answer?.data || answer?.error).length;
  let phrase, busy = false;
  if (noAnswer) phrase = limited ? said('too many checks', 'Too many requests came at once. Try again in a minute.')
    : said('the pool didn’t answer', 'So we can’t say how much comes back. No number is better than a wrong one.');
  else if (!unsellable && m.noMarket) phrase = said('no exit market', curve.error!.message);
  else if (unsellable && verdict && amountUsd === null) phrase = said(`${inPen(0)} back`, 'Sales are blocked.');
  else if (!gesture || amountUsd === null) {
    // Свой сценарий без суммы: молчит котировка, кривая или неизвестно, сколько это монет.
    const why = lost ?? (!custom ? (answer.shown === 'linked' && gap) || answer.reason
      : scenario?.stamp ? NO_QUEUE_QUOTE : events.some((e) => Number.isNaN(e.tokens)) ? NO_DECIMALS : undefined);
    busy = !verdict || waiting || asking;
    phrase = !busy ? said('we can’t tell', why || OUT_OF_RANGE) : (
      <Writing answer={`loading ${coinType} ${loading}`}>
        <Verdict title={asked} say={loading} reason={meanwhile} busy done={got / 4} long={long} />
      </Writing>
    );
  } else {
    phrase = (
      <Verdict title={title} amount={amountUsd} back={sum!} atMost={atMost} state={gesture} onAmount={edit} live long={long}
        breakEven={buying && sum! > 0 ? (amountUsd / sum! - 1) * 100 : 0}
        reason={<>{story}.{sum === 0 && <span className="ti-even">A higher price changes nothing.</span>}</>} />
    );
  }

  /** Почему у исхода «Not checked». Запас внизу блока — под две причины и «Try again» (screens.css, `.outs`). */
  const whyNot = (id: string | number) => {
    if (token.error && id !== 'you') return 'The coin was not checked.';
    if (clusters.error && (id === 'linked' || id === 'holder' || id === 'all')) return 'Wallets were not checked.';
    if (m.partial && (id === 'linked' || id === 'all')) return 'Not all wallets were checked.';
    const { tokens, quoted = false } = world.find((e) => e.id === id) as { tokens: number; quoted?: boolean } | undefined ?? m.outcome(id as OutcomeId);
    if (Number.isNaN(tokens)) return m.decimals === null ? 'Token decimals are unknown.' : 'The supply is unknown.';
    return quoted ? NO_QUEUE_QUOTE : 'We have no quote for a sale this big.';
  };
  // Пул не ответил — причина и повтор уже во фразе. Сумму не назвала сама фраза — причина тоже там, второй раз её не пишем.
  const reasons = noAnswer || busy ? [] : [...new Set(outcomes.filter((o) => o.back === null).map((o) => whyNot(o.id)))];
  // Три разные причины на это место не помещаются.
  const causes = !gesture ? undefined : reasons.length > 2 ? 'Not enough data for these.' : reasons.join(' ');
  // Суммы на кривой нет, и без котировки считать не из чего. «Рынка нет» — ответ: повтор его не изменит.
  const off = offCurve(state);
  const unquoted = off && [m.x, m.base].some((x) => { const error = answerFor(state, state.amountUsd, x)?.error; return error && error.code !== 'NO_MARKET'; });
  // Остальное повтор не изменит. Отказавшую котировку повторяем и тогда, когда у всех строк уже есть пределы.
  const again = !noAnswer && !busy && (unquoted || (reasons.length > 0 && (token.error || clusters.error || m.partial)));
  // Строки и причины ещё придут — ссылки под ними сдвинулись бы: до ответа их не видно, а место занято.
  const unseen = busy || !sellersIn ? { visibility: 'hidden' } as const : undefined;

  // Ответ — это монета, сумма и исход. Во фразе ещё и сколько вернётся: точная котировка с той же суммой ничего не переписывает.
  const key = busy ? null : [coinType, buying ? 'buying' : 'holding', amountUsd === null ? '' : usd(amountUsd), planText(plan)].join(' ');

  const word = verdict && (dead ? 'No way out' : BADGES[verdict.level].word);
  // «Кластеры ещё не проанализированы» (INVALID_INPUT) — не отказ: цифры пока из кривой.
  const quote = (answerFor(state, state.amountUsd, m.x) ?? answerFor(state, state.amountUsd, m.base))?.error;
  const quoteError = buying && !unsellable && quote?.code !== 'INVALID_INPUT' ? quote?.message : undefined;
  const group = largestLinked(m.counted);
  // Проверка неполная — в ссылке кошельки всех найденных групп, то же число, что в строке Holders: проданные группы — только если других нет.
  const linked = m.partial ? m.counted!.clusters.filter((c) => c.kind === 'linked') : group ? [group] : [];
  const named = linked.some(holds) ? linked.filter(holds) : linked;
  const wallets = named.reduce((sum, c) => sum + c.wallets.length, 0);
  // Группа всё продала — исхода о ней нет, и ссылка говорит почему. Проверка неполная — строка «Linked wallets sell first» стоит, причина под ней.
  const sold = !m.partial && !named.some(holds);
  /** Лёд держит, но у создателя крупная доля: «Safe» — только если продать раньше него. */
  const ifFirst = verdict?.level === 'solid' ? m.creator : undefined;
  /** Почему такой вердикт. Причина — тот же исход, что во фразе: вместо его суммы, второй раз, — факт за ней. */
  const because = ({ reason: { checkId, text, lossUsd }, preliminary }: NonNullable<typeof verdict>) => {
    // «Sales are blocked» уже во фразе, а чего ждём — сразу после слова.
    if (unsellable || (preliminary && checkId === 'clusters')) return '';
    // Причина — готовая фраза. Имя проверки только там, где без него не ясно, о каком праве речь: «The supply can be increased».
    const reason = ` ${checkId === 'mint' && !/mint/i.test(text) ? `${REASON_NAMES.mint}: ` : ''}${text.replace(/\.$/, '')}.`;
    if (lossUsd === null) return reason;
    if (checkId === 'queue' && group) {
      const holds = `${wallets} linked wallets hold ${sharePct(named.reduce((sum, c) => sum + c.supplyPct, 0))} of supply`;
      // Сумма здесь — только за найденной частью группы: её не называем.
      if (m.partial) return ` At least ${holds}, and not every wallet was checked.`;
      if (gesture && value === 'linked') {
        // Доля выпуска сама не объясняет потерю: рядом цена этих монет и сколько продаж пул выдерживает. Глубже сетки — не измерено.
        const [word, sold] = m.curves?.sell.length ? sinks(m.curves, 20) : ['over', 0];
        return ` ${holds}${m.groupPaperUsd ? `, ${short(m.groupPaperUsd)} on paper` : ''}.${word === 'over' ? '' : ` Selling ${word} ${short(sold, 2)} drops the price 20%.`}`;
      }
    }
    // Пока считаем, за причиной идёт ещё одна фраза: с фактом они помещаются на своё место при любом исходе.
    if (!gesture || checkId !== 'exit' || (value !== 'you' && !preliminary)) return reason;
    const drop = m.curves ? priceDropPct(m.curves, holding ?? buy(m.curves, state.amountUsd) ?? NaN) : null;
    return drop === null ? reason : ` Your sale lowers the price by ${percent(drop)}, and the pool fee is ${percent(m.curves!.feePct)}.`;
  };
  // Худший случай — наименьшая сумма списка, из равных — верхняя: предел, опущенный до точной суммы, её не хуже.
  // Пока сумма есть не у всех строк, его не называем.
  const worst = !unsellable && outcomes.every((o) => o.sum?.usd != null)
    ? outcomes.reduce((min, o) => (o.sum!.usd !== min.sum!.usd && rank(o.sum!) < rank(min.sum!) ? o : min)) : undefined;
  const worstText = worst && backText(worst.sum!.usd!, worst.sum!.atMost);
  // Условие — словами строки списка; на телефоне всё вместе — не больше трёх строк (screens.css, `.under`).
  const worstIf = worst && (inWords(world.filter((e) => e.id === worst.id))[0] ?? withTheirs(sellsFirst(worst.id === 'linked' && !worst.share ? 'you' : seller(worst.id as OutcomeId)), worst.share));
  const estimate = !custom && answer.estimate;
  const post = explain?.post;

  return (
    <>
      {old && (
        <Notice label="This check is old" title={`Checked ${Math.floor(ageMs / 60_000)} minutes ago.`}
          actions={<Button size="sm" variant="primary" onClick={onRetry}>Check again</Button>}>
          The price may have moved since then, so these sums are old.
        </Notice>
      )}
      <div className={cx('check', planOpen && 'is-fixing', old && 'old')}>
        <Writing className="main" answer={key && `phrase ${key} ${gesture ? backText(sum!, atMost) : ''}`} still={still} budgetMs={opened ? penMs.change : penMs.phrase}>
          {phrase}
          {/* Высота этих строк занята заранее (screens.css): ни ответ, ни другой исход не сдвинут то, что ниже. */}
          <div className="under">
            {!noAnswer && (
              <p className="level print-text" role="status" aria-label="Verdict">
                {!verdict ? '\u00a0' : <>
                  {ifFirst ? <><b>{word} if you sell first.</b>{` The creator holds ${sharePct(ifFirst.supplyPct)} of supply${m.sellers?.groups[ifFirst.id]?.usd == null ? ', and we could not check their sale' : ''}.`}</>
                    : <><b>{word}.</b>{because(verdict)}</>}
                  {verdict.preliminary && ' Preliminary: still checking linked wallets.'}
                </>}
              </p>
            )}
            {quoteError !== undefined && <p className="fine" role="status">No exact quote{!off && ', the numbers come from the price curve'}. {quoteError}</p>}
            {noAnswer && <>
              {!limited && <p className="fine">{curve.error!.message}</p>}
              <div className="btns after"><Button variant="primary" onClick={onRetry}>Try again</Button></div>
            </>}
            {/* Источник и время — только в строках фактов ниже: так решил человек 25.12. */}
            {gesture && !mine && (estimate || worst) && (
              <p className="fine">
                {[estimate && 'Estimate', worst && (worst.sum!.usd === sum || worstText === backText(sum!, atMost) ? 'This is the worst case' : `Worst case ${worstText} if ${worstIf}`)].filter(Boolean).join(DOT)}
              </p>
            )}
            {(!verdict || waiting) && <p className="fine">{'\u00a0'}</p>}
          </div>
        </Writing>
        {/* Приговор — вместе с фразой: пока она не готова, здесь то же, что при любой загрузке. */}
        {dead && !busy ? (
          <section className="outs" aria-label="What to do">
            <h2 className="print-row outs-head">What to do</h2>
            <p className="print-text">
              {buying ? 'Don’t buy it.' : 'Don’t buy more of it.'}{' '}
              {unsellable ? 'Sales don’t go through, so the money has no way back.' : 'We found no pool that takes it back.'}
            </p>
          </section>
        ) : (
          <div className="outs" hidden={planOpen} ref={outs} tabIndex={-1}>
            {choosing && !noAnswer && !dead ? <>
              <EventList items={offered.map((e) => ({ id: e.id, label: e.title, at: hours(plan.at[e.id] ?? 0) }))} value={ids} onDone={() => choose(false)}
                onChange={(on) => toggle(on.find((id) => !ids.includes(id)) ?? ids.find((id) => !on.includes(id))!)} />
              <p className="own-hint fine">Slide the black tags to change the time</p>
            </> : <>
              <Writing answer={key && `outcome ${coinType} ${value}`} still={still} budgetMs={penMs.change}>
                <ScenarioList label="Outcomes" items={outcomes} value={value} onChange={pick} />
              </Writing>
              {(causes || again) && (
                <p className="fine outs-why">
                  {causes}{' '}
                  {again && <Button variant="text" onClick={() => { outs.current?.focus({ preventScroll: true }); onRetry(); }}>Try again</Button>}
                </p>
              )}
              {/* Свой сценарий собирают на графике: нет его — нечего и собирать. */}
              {!noAnswer && <Button variant="text" className="own-open" style={unseen} disabled={dead} onClick={() => choose(true)}>Make your own</Button>}
              {group ? <Button variant="text" className="map-open" style={unseen} href={mapHref(coinType, state.amountUsd)} prefetch={false}>Show the {wallets} linked wallets{m.partial && ' we found'}{sold && ', they hold nothing now'}</Button>
                : <span className="map-open print-base">{'\u00a0'}</span>}
            </>}
          </div>
        )}
        {/* Раз открытую панель не убираем, только прячем: подпись и digest живут внутри неё. */}
        {state.fixUsd !== undefined && !unsellable && (
          <FixTrade curve={m.curves} error={curve.error?.message} errorKind={m.noMarket ? 'unknown' : 'error'} blocked={m.refused}
            scenario={order} amountUsd={state.fixUsd} limits={limits} onLimits={setLimits}
            token={{ symbol: m.info?.symbol || 'tokens', decimals: m.decimals }}
            open={planOpen} onClose={onClose} old={old} onRecheck={onRetry} after={watch(state.amountUsd)}
            onBought={(paidUsd, got) => addPurchase({
              coinType, symbol, amountUsd: paidUsd, tokens: got !== undefined && m.decimals !== null ? toTokens(got, m.decimals) : undefined,
            })} />
        )}
        {!noSums && <div className="wide beside" ref={chart}>
          <Writing answer={key && scenario ? `chart ${key}` : null} still={still} onDone={() => setOpened(true)}
            budgetMs={opened ? penMs.change : penMs.chart} afterMs={opened ? 0 : penMs.chartAfter}>
            <WhatIfChart liquidity={token.data?.liquidity ?? (token.error && null)} curves={m.curves} scenario={scenario ?? (busy ? undefined : null)}
              events={all} at={plan.at} sellAt={plan.sellAt} holding={!buying} onDrop={toggle}
              // Метки — только у своего сценария: готовый исход не двигают.
              onMove={mine && ((id, step) => {
                setStill(true);
                slide(id === 'sell' ? { ...plan, sellAt: step } : { ...plan, at: { ...plan.at, [id]: step } });
              })} />
          </Writing>
        </div>}
        {/* Прячем, а не убираем: после плана фокус возвращается на кнопку, которая его открыла. */}
        {buying && !noSums && (
          <div className="wide" hidden={planOpen}>
            <div className="tools">
              <AmountRuler label="How much you buy" value={state.amountUsd} onChange={(value) => { setStill(true); move(value); }} safeUpTo={busy ? undefined : m.safeUpTo} word={word} />
              <div>
                <TokenCard coinType={coinType} amountUsd={state.amountUsd} label="Share" disabled={busy}>
                  {old ? <Button variant="primary" onClick={onRetry}>Check again</Button>
                    : !dead && (
                      <Button variant="primary" aria-expanded={planOpen} disabled={busy}
                        // Safari кнопку по клику не фокусирует, а панели нужно знать, куда вернуть фокус.
                        onClick={(event) => { event.currentTarget.focus(); onFix(); }}>{gesture !== 'holds' ? 'Fix this trade' : ifFirst ? 'Buy with limits' : 'Buy safely'}</Button>
                    )}
                  {watch(state.amountUsd)}
                </TokenCard>
              </div>
            </div>
          </div>
        )}
        {!buying && (
          <div className="wide after" ref={after} tabIndex={-1}>
            {kept && <Since coin={kept} />}
            <div className="btns">
              {watch(amountUsd ?? state.amountUsd, holding)}
              {/* Кнопка исчезнет вместе с покупкой: фокус остаётся на этом месте. */}
              {kept?.boughtAt && <Button variant="text" onClick={() => { after.current?.focus(); forget(coinType); }}>Forget this purchase</Button>}
            </div>
          </div>
        )}
        {post && (post.text || post.truncated || post.claims.length > 0) && (
          <div className="wide from-post">
            <Tweet post={post} />
            {/* Пояснение к статусу зависит от ответа о монете: до него статусы ждут, иначе текст сменился бы на глазах. */}
            {post.claims.length > 0 && <Claims data={m.tokenSettled ? explain?.data?.claims : undefined} claims={post.claims} token={token.data} error={explain?.error?.message} />}
          </div>
        )}
        <div className="wide facts">
          <Facts coinType={coinType} state={state} m={m} open={open} onOpen={setOpen} shown={ids} onToggle={toggle}
            onCheck={onCheck} onExplain={onExplain} onRetry={onRetry} />
        </div>
      </div>
    </>
  );
}
