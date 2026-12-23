// Экран токена (DESIGN.md «Trade», ADR-0031): фраза и исходы, график, линейка с кнопками, пост, факты.
// Данные приходят аргументом, считает model(). Своё — только то, что открыто и что поставлено на график.
import { useState } from 'react';
import { buy } from '../../lib/curve';
import { SCREEN_STALE_MS } from '../../lib/thresholds';
import { Claims, Tweet } from '../claims';
import { Facts } from '../facts';
import { REASON_NAMES } from '../figures';
import { lastStep, WhatIfChart } from '../ink/chart.tsx';
import { Button, Pick } from '../ink/forms.tsx';
import { NOT_CHECKED, ScenarioList, type Scenario } from '../ink/lists.tsx';
import { cx, iceOf, inPen, usd } from '../ink/pen.ts';
import { AmountRuler } from '../ink/ruler.tsx';
import { Notice, Sum, Verdict } from '../ink/text.tsx';
import { FixTrade } from '../swap';
import { DEFAULT_LIMITS } from '../swap/view';
import { BADGES, NO_QUEUE_QUOTE, outcomeText, StampLabel } from '../ui';
import { useMove } from '../use-move';
import { answerFor, model, outcomeLevel, outcomeName, type OutcomeId, type ScreenState } from './model';
import { eventsOf, inTurn, runScenario, screenEvents, SUPPLY } from './scenario';

export interface ViewProps {
  coinType: string;
  state: ScreenState;
  ageMs?: number;                          // сколько назад пришли цены
  onAmount: (amountUsd: number) => void;
  onSettled: (amountUsd: number) => void;
  onOutcome: (outcome: OutcomeId) => void;
  onHolding: (tokens: number | undefined) => void;
  onCheck: () => void;
  onFix: () => void;
  onClose: () => void;
  onShare: () => void;
  onExplain: () => void;
  onRetry: () => void;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

export function TokenView({ coinType, state, ageMs = 0, onAmount, onSettled, onOutcome, onHolding, onCheck, onFix, onClose, onShare, onExplain, onRetry }: ViewProps) {
  const m = model(state);
  const move = useMove(onAmount, onSettled);
  const [open, setOpen] = useState<string | null>(null);
  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  // Что стоит на графике, если это не готовый исход: id событий.
  const [own, setOwn] = useState<string[]>();
  const { token, curve, clusters, holding, explain, share } = state;
  const { amountUsd, answer, verdict, dead, unsellable } = m;   // в «Holding» сумма — цена монет на руках, null — цены нет
  const buying = holding === undefined;
  const planOpen = buying && !unsellable && state.fixUsd !== undefined && !state.fixClosed;
  const failed = curve.error && !m.noMarket;
  const old = ageMs > SCREEN_STALE_MS;

  // Исходы и события мира — одно и то же: набор событий до твоей продажи.
  const all = screenEvents(token.data, m);
  const world = all.filter((e) => ['sui', 'mint', 'freeze'].includes(e.id));
  const preset = (id: OutcomeId) => eventsOf(id, all, m.base);
  // Продать нельзя — исходов нет: продажи закрыты с самого начала.
  const ids = unsellable ? ['blocked'] : own ?? preset(answer.shown!);
  const run = (on: string[]) => (m.curves && verdict && amountUsd !== null
    ? runScenario({ curves: m.curves, amountUsd, holding, events: all, at: inTurn(on, lastStep), sellAt: lastStep, quoted: m.quoted }) : undefined);
  const counted = run(ids);
  const scenario = counted && (own || unsellable ? counted : { ...counted, exitUsd: answer.sumUsd });
  const sum = unsellable ? 0 : own ? scenario?.exitUsd ?? null : answer.sumUsd;

  // Кривая в пути — строка пустая; отказала или сумма вне сетки — «Not checked».
  const back = (value: number | null | undefined) => value ?? (m.curves || curve.error ? null : undefined);
  const outcomes: (Scenario<string | number> & { ids: string[] })[] = [
    ...m.outcomes.filter((o) => typeof o.id !== 'number').map((o) => ({ id: o.id, label: o.name, back: back(o.usd), ids: preset(o.id) })),
    // Продавцы в пути — их строки уже стоят; отчёта не будет — «Not checked».
    ...(m.counted ? [] : (['linked', 'holder', 'all'] as const).map((id) => ({ id, label: outcomeName(id), back: clusters.error ? null : undefined, ids: [id] }))),
    { id: SUPPLY, label: outcomeName(SUPPLY), back: token.data || token.error ? back(m.outcome(SUPPLY).usd) : undefined, ids: preset(SUPPLY) },
    ...world.map((e) => ({ id: e.id, label: e.title, back: back(run([e.id])?.exitUsd), ids: [e.id] })),
  ];
  const value = own ? outcomes.find((o) => same(o.ids, ids))?.id : answer.shown;
  const pick = (id: string | number) => {
    if (world.some((e) => e.id === id)) return setOwn([String(id)]);
    setOwn(undefined);
    onOutcome(id as OutcomeId);
  };

  // При переключении на руках столько, сколько купили бы на эту сумму.
  const bought = m.curves && m.decimals !== null ? buy(m.curves, state.amountUsd) : null;
  const symbol = m.info?.symbol || coinType.split('::').at(-1)!;
  const long = !buying || symbol.length > 7;
  const coin = (
    <>
      {buying && bought === null ? 'Buying' : (
        <Pick label="Buying or holding" value={buying ? 'buying' : 'holding'} options={[{ id: 'buying', label: 'Buying' }, { id: 'holding', label: 'Holding' }]}
          onChange={(id) => onHolding(id === 'holding' ? bought! : undefined)} />
      )}{' '}
      {symbol}
    </>
  );
  const title = <>{coin}<br />{buying ? 'for' : 'worth'}</>;
  // У монет на руках сумма — их цена: другая сумма — другое число монет. При открытом плане сумму не правят.
  const edit = planOpen ? undefined : buying ? move : amountUsd ? (value: number) => onHolding((holding * value) / amountUsd) : undefined;

  const gap = answer.queueGap && (answer.queueGap === 'refused' ? NO_QUEUE_QUOTE
    : 'What you keep if linked wallets sell first is outside the measured range. It needs an exact quote.');
  const events = all.filter((e) => ids.includes(e.id));
  const story = unsellable ? 'because sales are blocked'
    : own?.length ? `if ${buying ? 'price returns to where it was before you bought, then ' : ''}${events.map((e) => e.title.replace(/^The /, 'the ')).join(', then ')}${scenario?.blocked ? '' : ', then you sell'}`
      : outcomeText(own ? 'you' : answer.shown!, answer.analysedOnly, !buying).replace(/^If/, 'if');
  const othersFirst = events.some((e) => e.kind === 'sell');
  const gesture = sum === null || amountUsd === null || !verdict ? undefined
    : unsellable ? 'through' : iceOf(outcomeLevel(amountUsd, sum, othersFirst ? m.ownUsd : sum, othersFirst), verdict.level !== 'solid');

  // Монеты на руках без цены: ждём её или рынка нет — суммы в фразе нет, спросили и не узнали — «Not checked».
  const asked = amountUsd === null ? (failed || m.curves ? <>{title} {NOT_CHECKED}</> : coin)
    : <>{title} {edit ? <Sum value={amountUsd} onChange={edit}>{usd(amountUsd)}</Sum> : usd(amountUsd)}</>;
  const said = (say: string, reason: string | undefined, busy?: boolean) => <Verdict title={asked} say={say} reason={reason} busy={busy} />;
  let phrase;
  if (!unsellable && failed) phrase = said('the pool didn’t answer', 'So we can’t say how much comes back. No number is better than a wrong one.');
  else if (!unsellable && m.noMarket) phrase = said('no exit market', curve.error!.message);
  else if (unsellable && verdict && amountUsd === null) phrase = said(`${inPen(0)} back`, 'Sales are blocked.');
  else if (!gesture || amountUsd === null) {
    phrase = verdict ? said('we can’t tell', (!own && answer.shown === 'linked' && gap) || answer.reason || 'This amount is outside the measured range.')
      : said('reading the pool', 'The printed part comes first, the corrections a moment later.', true);
  } else {
    phrase = (
      <Verdict title={title} amount={amountUsd} back={sum!} state={gesture} onAmount={edit} long={long}
        breakEven={buying && !planOpen && sum! > 0 ? (amountUsd / sum! - 1) * 100 : 0}
        reason={<>{story}.{sum === 0 && <span className="ti-even">A higher price changes nothing.</span>}</>} />
    );
  }

  const word = verdict && (dead ? 'No way out' : BADGES[verdict.level].word);
  // «Кластеры ещё не проанализированы» (INVALID_INPUT) — не отказ: цифры пока из кривой.
  const quote = (answerFor(state, state.amountUsd, m.x) ?? answerFor(state, state.amountUsd, m.base))?.error;
  const quoteError = buying && !unsellable && quote?.code !== 'INVALID_INPUT' ? quote?.message : undefined;
  const sharing = !!share && !share.error;
  const stamp = scenario?.stamp ?? (own ? m.curves?.stamp : answer.stamp);
  const { worst } = answer;
  const post = explain?.post;

  return (
    <>
      {old && (
        <Notice label="Old check" title={`Checked ${Math.floor(ageMs / 60_000)} minutes ago.`} actions={<Button size="sm" onClick={onRetry}>Check again</Button>}>
          The price may have moved since then.
        </Notice>
      )}
      <div className={cx('check', planOpen && 'is-fixing')}>
        <div className="main">
          {phrase}
          <p className="level print-text" role="status" aria-label="Verdict">
            {verdict ? <>
              <b>{word}.</b> {REASON_NAMES[verdict.reason.checkId]}: {verdict.reason.text.replace(/\.$/, '')}.
              {verdict.preliminary && ` Preliminary verdict: ${clusters.error ? 'linked wallets were not checked.' : 'still checking linked wallets.'}`}
            </> : '\u00a0'}
          </p>
          {gap && gesture && <p className="fine">{gap}</p>}
          {quoteError !== undefined && <p className="fine" role="status">No exact quote, the numbers come from the price curve. {quoteError}</p>}
          {failed && !unsellable && <>
            <p className="fine">{curve.error!.message}</p>
            <div className="btns"><Button onClick={onRetry}>Try again</Button></div>
          </>}
          {gesture && stamp && (
            <p className="fine">
              {!own && answer.estimate && 'Estimate · '}
              {!own && worst && (usd(worst.usd) === usd(sum!) ? 'This is the worst case · ' : `Worst case ${usd(worst.usd)} · `)}
              <StampLabel stamp={stamp} />
            </p>
          )}
        </div>
        {dead ? (
          <section className="outs" aria-label="What to do">
            <h2 className="print-row outs-head">What to do</h2>
            <p className="print-text">
              {buying ? 'Don’t buy it.' : 'Don’t buy more of it.'}{' '}
              {unsellable ? 'Sales don’t go through, so the money has no way back.' : 'We found no pool that takes it back.'}
            </p>
          </section>
        ) : (
          <div className="outs" hidden={planOpen}>
            <ScenarioList label="Outcomes" items={outcomes} value={value} onChange={pick} />
          </div>
        )}
        {/* Раз открытую панель не убираем, только прячем: подпись и digest живут внутри неё. */}
        {state.fixUsd !== undefined && !unsellable && (
          <FixTrade curve={m.curves} error={curve.error?.message} errorKind={m.noMarket ? 'unknown' : 'error'} blocked={m.refused}
            amountUsd={state.fixUsd} limits={limits} onLimits={setLimits}
            token={{ symbol: m.info?.symbol || 'tokens', decimals: m.decimals }}
            open={planOpen} onClose={onClose} />
        )}
        <div className="wide beside">
          <WhatIfChart liquidity={token.data?.liquidity ?? (token.error && null)} curves={m.curves} scenario={scenario ?? (verdict && null)} events={all} at={inTurn(ids, lastStep)} holding={!buying} />
        </div>
        {/* Прячем, а не убираем: после плана фокус возвращается на кнопку, которая его открыла. */}
        {buying && !(failed && !unsellable) && (
          <div className="wide" hidden={planOpen}>
            <div className="tools">
              <AmountRuler label="How much you buy" value={state.amountUsd} onChange={move} safeUpTo={m.safeUpTo} word={word} />
              <div>
                <div className="btns">
                  {old ? <Button variant="primary" onClick={onRetry}>Check again</Button>
                    : !dead && (
                      <Button variant="primary" aria-expanded={planOpen}
                        // Safari кнопку по клику не фокусирует, а панели нужно знать, куда вернуть фокус.
                        onClick={(event) => { event.currentTarget.focus(); onFix(); }}>{gesture === 'holds' ? 'Buy safely' : 'Fix this trade'}</Button>
                    )}
                  <Button disabled={sharing} onClick={onShare}>Share</Button>
                </div>
                <p className="fine" role="status">{sharing ? 'Making the card…' : share?.error ? `No card. ${share.error.message}` : '\u00a0'}</p>
              </div>
            </div>
          </div>
        )}
        {post && (post.text || post.truncated || post.claims.length > 0) && (
          <div className="wide from-post">
            <Tweet post={post} />
            {post.claims.length > 0 && <Claims data={explain?.data?.claims} claims={post.claims} error={explain?.error?.message} />}
          </div>
        )}
        <div className="wide facts">
          <Facts coinType={coinType} state={state} m={m} open={open} onOpen={setOpen} shown={ids}
            onToggle={(id) => setOwn(ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id])}
            onCheck={onCheck} onExplain={onExplain} />
        </div>
      </div>
    </>
  );
}
