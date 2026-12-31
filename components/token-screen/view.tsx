import { useEffect, useRef, useState } from 'react';
import { buy, priceDropPct } from '../../lib/curve';
import { SCREEN_STALE_MS, SUI_DROP_PCT } from '../../lib/thresholds';
import { Claims, Tweet } from '../claims';
import { Facts } from '../facts';
import { short } from '../facts/parts.tsx';
import { sinks } from '../facts/pool.tsx';
import { REASON_NAMES } from '../figures';
import { heightsOf, lastStep, WhatIfChart } from '../ink/chart.tsx';
import { Button, Pick, Triangle } from '../ink/forms.tsx';
import { EventList, NOT_CHECKED, ScenarioList, type Scenario } from '../ink/lists.tsx';
import { backText, cx, iceOf, inPen, percent, roundUsd, type Share, sharePct, usd, usdSmall, withTheirs } from '../ink/pen.ts';
import { AmountRuler } from '../ink/ruler.tsx';
import { Notice, OneLine, Sum, Verdict } from '../ink/text.tsx';
import { hours } from '../ink/time.tsx';
import { Blank, type Box, Boxes, phraseMs } from '../ink/wait.tsx';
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
import { eventsOf, inTurn, inWords, type Plan, planText, poolPair, runScenario, screenEvents, SUPPLY, toggled } from './scenario';

export interface ViewProps {
  coinType: string;
  state: ScreenState;
  ageMs?: number;
  own?: Plan;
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

// In ms. Writing adds a margin of 100 ms.
const penMs = { phrase: 860, rows: 650, chartAfter: 860, chart: 840, change: 300 };
/** In seconds, how long each part of the check usually takes. */
const usual = { token: 2, curve: 2, clusters: 11, quote: 2 };
const PRELIMINARY = ' Preliminary: still checking linked wallets.';
const noCapital = (words: string) => words.replace(/^If/, 'if');
/** With the wallets the sentence gets a line longer: its space is kept, and the break-even stays below it. */
const longest = (holding: boolean) => `−50% ${noCapital(withTheirs(outcomeText('linked', false, holding), { pct: 16.67 }))}.`;
const rowName = (id: string | number) => (id === 'sui' ? `SUI falls ${SUI_DROP_PCT}%` : outcomeName(id as OutcomeId));

const same = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
const list = new Intl.ListFormat('en');
/** These come from /api/token, the rest are sellers from /api/clusters. */
const FROM_TOKEN = /^(sui|mint|freeze|blocked|supply-.+)$/;
/** Lower is worse. "under $33" ranks below exact $33 and $32: a bound is rounded up. */
const rank = ({ usd, atMost }: Exit) => (usd === 0 ? -1 : atMost ? Math.ceil(usd!) - 1.5 : roundUsd(usd!));
const ready = (ids: string[]): Plan => ({ at: inTurn(ids, lastStep), sellAt: lastStep });

export function TokenView({ coinType, state, ageMs = 0, own, onOwn, onAmount, onSettled, onOutcome, onHolding, onCheck, onFix, onClose, onExplain, onRetry }: ViewProps) {
  const now = model(state);
  const asks = (x: typeof now.x) => !now.unsellable && awaitsQuote(state, x);
  const m = asks(now.base) ? { ...now, verdict: undefined } : now;
  const asking = asks(m.x) || asks(m.base);
  const [still, setStill] = useState(false);
  /** Whether the sellers were in when the screen was drawn. After that every change is quick. */
  const [drawn, setDrawn] = useState<boolean>();
  const move = useMove(onAmount, (value) => { setStill(false); onSettled(value); });
  const slide = useMove<Plan>(onOwn, () => setStill(false));
  const [open, setOpen] = useState<string | null>(null);
  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  const [picked, setPicked] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const outs = useRef<HTMLDivElement>(null);
  const chart = useRef<HTMLDivElement>(null);
  const after = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (choosing && window.matchMedia('(min-width: 1101px)').matches) chart.current?.querySelector('.ti-tag')?.scrollIntoView({ block: 'nearest' });
  }, [choosing]);
  const { token, curve, clusters, holding, explain } = state;
  const { amountUsd, answer, verdict, dead, unsellable } = m;
  const buying = holding === undefined;
  const planOpen = buying && !unsellable && state.fixUsd !== undefined && !state.fixClosed;
  const failed = curve.error && !m.noMarket;
  const noAnswer = failed && !unsellable;
  // Without a market "No way out" and its reason stay on the screen.
  const noSums = noAnswer || m.noMarket;
  const limited = curve.error?.code === 'RATE_LIMITED';
  const old = ageMs >= SCREEN_STALE_MS;

  const all = screenEvents(token.data, m);
  const world = all.filter((e) => ['sui', 'mint', 'freeze'].includes(e.id));
  const preset = (id: OutcomeId) => eventsOf(id, all, m.base);
  const offered = all.filter((e) => e.id !== 'blocked' && !(e.x?.source === 'preset' && Number.isNaN(e.tokens)));
  // The URL may name an event this coin doesn't have: wait while the reports load, then skip it.
  const known = own && { ...own, at: Object.fromEntries(Object.entries(own.at).filter(([id]) => offered.some((e) => e.id === id))) };
  const sellersIn = m.tokenSettled && !!(m.counted || clusters.error);
  const waiting = !!own && !dead && !sellersIn && !same(Object.keys(own.at), Object.keys(known!.at));
  // Without the unchecked event the amount would belong to a different scenario, so none is shown.
  const gone = own && !dead && !waiting ? Object.keys(own.at).filter((id) => !(id in known!.at)) : [];
  const lost = clusters.error && gone.some((id) => !FROM_TOKEN.test(id)) ? 'Linked wallets from this link were not checked.'
    : token.error && gone.some((id) => FROM_TOKEN.test(id)) ? 'Events from this link were not checked.' : undefined;
  const mine = dead ? undefined : waiting ? own : known;
  const event = mine ? undefined : world.find((e) => e.id === picked)?.id;
  const custom = !!mine || !!event;

  const plan = unsellable ? ready(['blocked']) : mine ?? ready(event ? [event] : preset(answer.shown!));
  const ids = Object.keys(plan.at);
  const events = all.filter((e) => plan.at[e.id]! <= plan.sellAt);
  // The user's own scenario is only about the sellers it names, so it has no uncounted ones.
  const uncounted = m.partial && !custom && (answer.shown === 'linked' || answer.shown === 'all');
  const run = ({ at, sellAt }: Plan, more?: boolean) => (m.curves && verdict && amountUsd !== null
    ? runScenario({ curves: m.curves, amountUsd, holding, events: all, at, sellAt, quoted: m.quoted, capped: m.capped, tvlUsd: m.tvlUsd, more }) : undefined);
  const counted = waiting || lost ? undefined : run(plan, uncounted);
  const scenario = counted && (custom || unsellable ? counted : { ...counted, exitUsd: answer.sumUsd, atMost: !!answer.atMost });
  const sum = unsellable ? 0 : custom ? scenario?.exitUsd ?? null : answer.sumUsd;
  const atMost = sum !== null && !!(custom ? scenario?.atMost : answer.atMost);

  const toggle = (id: string) => onOwn(toggled(plan, id));
  /** The pressed button disappears with the list, so keep the focus here. */
  const choose = (on: boolean) => {
    outs.current?.focus();
    setChoosing(on);
    if (on) onOwn(plan);
  };

  const back = (sum?: Exit) => (sum?.usd == null ? ((m.curves || curve.error) && !asking ? null : undefined)
    : !m.tokenSettled ? undefined : sum.atMost ? backText(sum.usd, true) : sum.usd);
  const inWorld = (id: string) => { const then = run(ready([id])); return then && { usd: then.exitUsd, atMost: then.atMost }; };
  const share = token.data || token.error ? m.outcome(SUPPLY) : undefined;
  const outcomes: (Scenario<string | number> & { ids: string[]; sum?: Exit; share?: Share })[] = [
    ...m.outcomes.filter((o) => typeof o.id !== 'number').map((o) => ({ id: o.id, label: o.name, sum: o, share: o.share, back: back(o),
      ids: m.partial && (o.id === 'linked' || o.id === 'all') ? [o.id] : preset(o.id) })),
    ...(m.counted ? [] : (['linked', 'holder', 'all'] as const).map((id) => ({ id, label: outcomeName(id), back: clusters.error ? null : undefined, ids: [id] }))),
    { id: SUPPLY, label: outcomeName(SUPPLY), sum: share, back: share && back(share), ids: preset(SUPPLY) },
    ...(token.data ? world.map((e) => { const then = inWorld(e.id); return { id: e.id, label: e.title, sum: then, back: back(then), ids: [e.id] }; })
      : [{ id: 'sui', label: rowName('sui'), back: token.error ? null : undefined, ids: ['sui'] }]),
  ];
  const prices = outcomes.flatMap((o) => heightsOf(run(ready(o.ids))?.frames ?? []).flatMap((price) => price ?? []));
  const group = largestLinked(m.counted);
  const has = (id: string) => outcomes.some((o) => o.id === id);
  const pair = token.data && poolPair(token.data);
  /**
   * An answer must not move the rows below it, so a row with nothing to calculate keeps its place and says why. Only the
   * largest holder goes away, when it is one of the sellers above: it is the last one, unless the rights add their rows.
   * A creator with a small share is not above.
   */
  const notes: Record<string, string | undefined> = {
    linked: group ? 'Already sold' : 'None found',
    all: has('linked') || has('holder') ? 'No others' : 'None found',
    sui: pair && !pair.includes('SUI') ? 'Not in this pool' : undefined,
    holder: !world.some((e) => e.id !== 'sui') ? undefined : !m.counted?.largestHolder ? 'None found' : has('linked') || has('all') ? 'See above' : 'The creator',
  };
  const listed = [...new Set<string | number>(['you', 'linked', 'all', SUPPLY, 'sui', 'holder', ...outcomes.map((o) => o.id)])].flatMap<Scenario<string | number>>((id) => (
    outcomes.find((o) => o.id === id) ?? (notes[id] ? { id, label: rowName(id), note: notes[id] } : [])));
  const sums = listed.flatMap((o) => (o.back == null ? [] : [o.id]));
  // Only what comes before your sale decides the amount.
  const value = waiting || lost ? undefined : custom ? outcomes.find((o) => same(o.ids, events.map((e) => e.id)))?.id : answer.shown;
  const pick = (id: string | number) => {
    if (own) onOwn(undefined);
    if (world.some((e) => e.id === id)) return setPicked(String(id));
    setPicked(undefined);
    onOutcome(id as OutcomeId);
  };

  const kept = useCoins()?.find((coin) => coin.coinType === coinType);
  const bought = m.curves && m.decimals !== null ? (kept?.boughtAt && kept.tokens) || buy(m.curves, state.amountUsd) : null;
  const symbol = m.info?.symbol || coinType.split('::').at(-1)!;
  // The name in the coin's address can be another one: the real one takes its place and moves nothing.
  const coin = (
    <OneLine text={`${buying ? 'Buying' : 'Holding'} ${symbol}`}>
      {buying && bought === null ? <span className="ti-pick" style={{ pointerEvents: 'none' }}>Buying<span style={{ visibility: 'hidden' }}><Triangle /></span></span> : (
        <Pick label="Buying or holding" value={buying ? 'buying' : 'holding'} options={[{ id: 'buying', label: 'Buying' }, { id: 'holding', label: 'Holding' }]}
          onChange={(id) => onHolding(id === 'holding' ? bought! : undefined)} />
      )}{' '}
      <span className="ti-pick ti-pick-coin">
        {symbol}<Triangle />
        <button type="button" aria-label="Check another token" onClick={({ currentTarget }) => currentTarget.closest('.ti-page')?.querySelector<HTMLElement>('.ti-topbar input')?.focus()} />
      </span>
    </OneLine>
  );
  const verb = buying ? 'for' : 'worth';
  const watch = (usd: number, tokens?: number) => <Watch coinType={coinType} symbol={symbol} amountUsd={usd} tokens={tokens} reports={state} />;
  // For coins held the amount is their price, so another amount is another number of coins.
  const edit = planOpen ? undefined : buying ? move : amountUsd ? (value: number) => onHolding((holding * value) / amountUsd) : undefined;

  const gap = answer.queueGap && (answer.queueGap === 'refused' ? NO_QUEUE_QUOTE
    : 'What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.');
  const seller = (id: OutcomeId) => (id === 'all' && m.creatorAlone ? 'creator' : id);
  const empty = new Set(m.counted?.clusters.filter((c) => c.kind === 'linked' && !c.supplyPct).map((c) => c.id));
  const told = inWords(events.filter((e) => !empty.has(e.id)));
  const story = unsellable ? 'because sales are blocked'
    : custom && told.length ? `if ${list.format([...(buying ? ['price returns to where it was before you bought'] : []), ...told])}`
      : noCapital(withTheirs(outcomeText(custom ? (events.length ? null : 'you') : answer.named && seller(answer.named), answer.analysedOnly, !buying), custom ? undefined : answer.share));
  // The phrase's amount is for state.amountUsd; a plan for another amount takes its
  // own from the curve. null: still loading.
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

  const asked = amountUsd === null ? (failed || m.curves ? <>{coin} <br />{verb} {NOT_CHECKED}</> : coin)
    : <>{coin} <br />{verb} {edit ? <Sum value={amountUsd} onChange={edit} /> : usdSmall(amountUsd)}</>;
  const said = (say: string, reason: string | undefined) => <Verdict title={asked} say={say} reason={reason} />;
  const linked = m.partial ? m.counted!.clusters.filter((c) => c.kind === 'linked') : group ? [group] : [];
  const named = linked.some(holds) ? linked.filter(holds) : linked;
  const wallets = named.reduce((sum, c) => sum + c.wallets.length, 0);
  const ownBack = outcomes[0]!.back, box = (name: string, usual: number, value?: number | string | null): Box => ({ name, usual, value: value ?? undefined, none: value === null ? NOT_CHECKED : undefined });
  const boxes = [
    box('Pool', usual.token, token.data ? short(token.data.liquidity.tvlUsd) : token.error && null),
    box('Your exit', usual.curve, ownBack),
    // As many as the verdict will name.
    box('Linked wallets', usual.clusters, wallets ? String(wallets) : m.counted && !m.partial ? 'none' : m.counted || clusters.error ? null : undefined),
  ];
  let phrase, busy = false, form = false;
  if (noAnswer) phrase = limited ? said('too many checks', 'Too many requests came at once. Try again in a minute.')
    : said('the pool didn’t answer', 'So we can’t say how much comes back. No number is better than a wrong one.');
  else if (!unsellable && m.noMarket) phrase = said('no exit market', curve.error!.message);
  else if (unsellable && verdict && amountUsd === null) phrase = said(`${inPen(0)} back`, 'Sales are blocked.');
  else {
    busy = (!gesture || amountUsd === null) && (!verdict || waiting || asking);
    form = (busy || (!unsellable && !!verdict?.preliminary)) && boxes.some(({ value, none }) => value === undefined && none === undefined);
    if (busy || (gesture && amountUsd !== null)) {
      // The wait and the answer are the same page. The phrase stays until the answer, the boxes say how far the check is.
      // Without them (one more quote for a check that is complete) the line runs under the phrase.
      const rise = busy ? null : (amountUsd! / sum! - 1) * 100;
      const wait = { say: 'reading the pool', ...(form ? { next: 'Pool depth first, then the wallets.' } : { line: { usual: [usual.quote], got: Number(!busy) } }) };
      phrase = (
        <Verdict title={coin} verb={verb} amount={amountUsd ?? undefined} back={busy ? undefined : sum!} atMost={!busy && atMost} state={gesture} onAmount={edit} live long={!buying} wait={wait}
          breakEven={(buying && !unsellable) || rise === Infinity ? rise : 0} reason={`${story}.`} room={longest(!buying)} />
      );
    } else {
      const why = lost ?? (!custom ? (answer.shown === 'linked' && gap) || answer.reason
        : scenario?.stamp ? NO_QUEUE_QUOTE : events.some((e) => Number.isNaN(e.tokens)) ? NO_DECIMALS : undefined);
      phrase = said('we can’t tell', why || OUT_OF_RANGE);
    }
  }

  const whyNot = (id: string | number) => {
    if (token.error && id !== 'you') return 'The coin was not checked.';
    if (clusters.error && (id === 'linked' || id === 'holder' || id === 'all')) return 'Wallets were not checked.';
    if (m.partial && (id === 'linked' || id === 'all')) return 'Not all wallets were checked.';
    const { tokens, quoted = false } = world.find((e) => e.id === id) as { tokens: number; quoted?: boolean } | undefined ?? m.outcome(id as OutcomeId);
    if (Number.isNaN(tokens)) return m.decimals === null ? 'Token decimals are unknown.' : 'The supply is unknown.';
    return quoted ? NO_QUEUE_QUOTE : 'We have no quote for a sale this big.';
  };
  const reasons = noAnswer || busy ? [] : [...new Set(outcomes.filter((o) => o.back === null).map((o) => whyNot(o.id)))];
  const causes = !gesture ? undefined : reasons.length > 2 ? 'Not enough data for these.' : reasons.join(' ');
  const off = offCurve(state);
  const unquoted = off && [m.x, m.base].some((x) => { const error = answerFor(state, state.amountUsd, x)?.error; return error && error.code !== 'NO_MARKET'; });
  const again = !noAnswer && !busy && (unquoted || (reasons.length > 0 && (token.error || clusters.error || m.partial)));
  const unseen = busy || !sellersIn ? { visibility: 'hidden' } as const : undefined;

  const key = busy ? null : [coinType, buying ? 'buying' : 'holding', amountUsd === null ? '' : usd(amountUsd), planText(plan)].join(' ');

  const quick = drawn === sellersIn;
  const word = verdict && (dead ? 'No way out' : BADGES[verdict.level].word);
  // INVALID_INPUT means the clusters are not analysed yet: the curve answers for now.
  const quote = (answerFor(state, state.amountUsd, m.x) ?? answerFor(state, state.amountUsd, m.base))?.error;
  const quoteError = buying && !unsellable && quote?.code !== 'INVALID_INPUT' ? quote?.message : undefined;
  const sold = !m.partial && !named.some(holds);
  const ifFirst = verdict?.level === 'solid' ? m.creator : undefined;
  /** The phrase already has this amount, so show the fact behind it instead. */
  const because = ({ reason: { checkId, text, lossUsd }, preliminary }: NonNullable<typeof verdict>) => {
    if (unsellable || (preliminary && checkId === 'clusters')) return '';
    const reason = ` ${checkId === 'mint' && !/mint/i.test(text) ? `${REASON_NAMES.mint}: ` : ''}${text.replace(/\.$/, '')}.`;
    if (lossUsd === null) return reason;
    if (checkId === 'queue' && group) {
      const holds = `${wallets} linked wallets hold ${sharePct(named.reduce((sum, c) => sum + c.supplyPct, 0))} of supply`;
      // The amount covers only the found part of the group.
      if (m.partial) return ` At least ${holds}, and not every wallet was checked.`;
      if (gesture && value === 'linked') {
        // Deeper than the grid the depth is not measured.
        const [word, sold] = m.curves?.sell.length ? sinks(m.curves, 20) : ['over', 0];
        return ` ${holds}${m.groupPaperUsd ? `, ${short(m.groupPaperUsd)} on paper` : ''}.${word === 'over' ? '' : ` Selling ${word} ${short(sold, 2)} drops the price 20%.`}`;
      }
    }
    if (!gesture || checkId !== 'exit' || (value !== 'you' && !preliminary)) return reason;
    const drop = m.curves ? priceDropPct(m.curves, holding ?? buy(m.curves, state.amountUsd) ?? NaN) : null;
    return drop === null ? reason : ` Your sale lowers the price by ${percent(drop)}, and the pool fee is ${percent(m.curves!.feePct)}.`;
  };
  const worst = !unsellable && outcomes.every((o) => o.sum?.usd != null)
    ? outcomes.reduce((min, o) => (o.sum!.usd !== min.sum!.usd && rank(o.sum!) < rank(min.sum!) ? o : min)) : undefined;
  const worstText = worst && backText(worst.sum!.usd!, worst.sum!.atMost);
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
        <div className="main">
          <Writing answer={key ? `phrase ${key} ${gesture ? backText(sum!, atMost) : ''}` : `reading ${coinType}`} waits={busy} keep still={still}
            cssMs={busy ? phraseMs : undefined} budgetMs={quick ? penMs.change : penMs.phrase}>
            {phrase}
          </Writing>
          <div className="under">
            {!noAnswer && (
              // The word stands in its place from the start, the boxes stand where the rest of the verdict will be.
              <p className="level print-text" role="status" aria-label="Verdict" data-room={form ? `Thin ice.${PRELIMINARY}` : undefined}>
                {form ? (
                  <span aria-hidden={!verdict || undefined}>
                    {verdict ? <b>{word}.</b> : <Blank like="Danger." />}{(verdict ? verdict.preliminary : !clusters.data && !clusters.error) && PRELIMINARY}
                  </span>
                ) : !verdict ? '\u00a0' : <>
                  {ifFirst ? <><b>{word} if you sell first.</b>{` The creator holds ${sharePct(ifFirst.supplyPct)} of supply${m.sellers?.groups[ifFirst.id]?.usd == null ? ', and we could not check their sale' : ''}.`}</>
                    : <><b>{word}.</b>{because(verdict)}</>}
                  {verdict.preliminary && PRELIMINARY}
                </>}
              </p>
            )}
            {form && <Boxes answer={`boxes ${coinType} ${usdSmall(state.amountUsd)}`} items={boxes} still={still} />}
            {quoteError !== undefined && <p className="fine" role="status">No exact quote{!off && ', the numbers come from the price curve'}. {quoteError}</p>}
            {noAnswer && <>
              {!limited && <p className="fine">{curve.error!.message}</p>}
              <div className="btns after"><Button variant="primary" onClick={onRetry}>Try again</Button></div>
            </>}
            {gesture && !mine && (estimate || worst) && (
              <p className="fine">
                {[estimate && 'Estimate', worst && (worst.sum!.usd === sum || worstText === backText(sum!, atMost) ? 'This is the worst case' : `Worst case ${worstText} if ${worstIf}`)].filter(Boolean).join(DOT)}
              </p>
            )}
          </div>
        </div>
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
              <Writing answer={sums.length ? `outcome ${coinType} ${value} ${sums.join()}` : null} keep still={still}
                budgetMs={quick ? penMs.change : penMs.rows}>
                <ScenarioList label="Outcomes" items={listed} value={value} onChange={pick} />
              </Writing>
              {(causes || again) && (
                <p className="fine outs-why">
                  {causes}{' '}
                  {again && <Button variant="text" onClick={() => { outs.current?.focus({ preventScroll: true }); onRetry(); }}>Try again</Button>}
                </p>
              )}
              {!noAnswer && <Button variant="text" className="own-open" style={unseen} disabled={dead} onClick={() => choose(true)}>Make your own</Button>}
              {group ? <Button variant="text" className="map-open" style={unseen} href={mapHref(coinType, state.amountUsd)} prefetch={false}>Show the {wallets} linked wallets{m.partial && ' we found'}{sold && ', they hold nothing now'}</Button>
                : <span className="map-open print-base">{'\u00a0'}</span>}
            </>}
          </div>
        )}
        {/* Once opened, only hide the panel: the signature and the digest live inside it. */}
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
          <Writing answer={key && scenario ? `chart ${key}` : null} still={still} onDone={() => setDrawn(sellersIn)}
            budgetMs={quick ? penMs.change : penMs.chart} afterMs={quick ? 0 : penMs.chartAfter}>
            <WhatIfChart liquidity={token.data?.liquidity ?? (token.error && null)} curves={m.curves} scenario={scenario ?? (busy ? undefined : null)}
              range={prices.length ? [Math.min(...prices), Math.max(...prices)] : undefined}
              events={all} at={plan.at} sellAt={plan.sellAt} holding={!buying} onDrop={toggle}
              onMove={mine && ((id, step) => {
                setStill(true);
                slide(id === 'sell' ? { ...plan, sellAt: step } : { ...plan, at: { ...plan.at, [id]: step } });
              })} />
          </Writing>
        </div>}
        {/* Hidden, not removed: after the plan the focus returns to its button. */}
        {buying && !noSums && (
          <div className="wide" hidden={planOpen}>
            <div className="tools">
              <AmountRuler label="How much you buy" value={state.amountUsd} onChange={(value) => { setStill(true); move(value); }} safeUpTo={busy ? undefined : m.safeUpTo} word={word} />
              <div>
                <TokenCard coinType={coinType} amountUsd={state.amountUsd} label="Share" disabled={busy}>
                  {old ? <Button variant="primary" onClick={onRetry}>Check again</Button>
                    : !dead && (
                      <Button variant="primary" aria-expanded={planOpen} disabled={busy}
                        // Safari doesn't focus a button on click, and the panel has to return the focus.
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
              {kept?.boughtAt && <Button variant="text" onClick={() => { after.current?.focus(); forget(coinType); }}>Forget this purchase</Button>}
            </div>
          </div>
        )}
        {post && (post.text || post.truncated || post.claims.length > 0) && (
          <div className="wide from-post">
            <Tweet post={post} />
            {/* The note on a status needs the token's response, otherwise the text would change in front of the user. */}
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
