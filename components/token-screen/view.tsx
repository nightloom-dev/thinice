// Экран токена сверху вниз по макету (ADR-0027, docs/design/DESIGN.md). Данные приходят аргументом, своё — только открытые строки.
import { useState } from 'react';
import { buy } from '../../lib/curve';
import { Answer, Risks } from '../answer';
import { Claims, Tweet } from '../claims';
import { ClusterGraph } from '../cluster-graph';
import { ClusterList } from '../clusters';
import { Entry } from '../entry';
import { Row, type RowId } from '../evidence';
import { Explain } from '../explain';
import { Chart, Scenario, Ways } from '../outcomes';
import { Pools } from '../pools';
import { Phrase } from '../phrase';
import { LiveProof } from '../proof';
import { TokenRights } from '../rights';
import { noSafeAmount } from '../safe';
import { AmountSlider, useMove } from '../slider';
import { UNKNOWN } from '../smart-input';
import { FixTrade } from '../swap';
import { DEFAULT_LIMITS } from '../swap/view';
import { Button, Card, Notice, usd } from '../ui';
import { answerFor, model, sameRequest, type OutcomeId, type ScreenState } from './model';

export interface ViewProps {
  coinType: string;
  state: ScreenState;
  onAmount: (amountUsd: number) => void;
  onSettled: (amountUsd: number) => void;
  onOutcome: (outcome: OutcomeId) => void;
  onHolding: (tokens: number | undefined) => void;
  onCheck: () => void;
  onFix: () => void;
  onClose: () => void;
  onShare: () => void;
  onExplain: () => void;
}

export function TokenView({ coinType, state, onAmount, onSettled, onOutcome, onHolding, onCheck, onFix, onClose, onShare, onExplain }: ViewProps) {
  const m = model(state);
  const move = useMove(onAmount, onSettled);
  const [open, setOpen] = useState<Partial<Record<RowId, boolean>>>({});
  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  const row = (id: RowId) => ({ id, open: !!open[id], onToggle: () => setOpen((o) => ({ ...o, [id]: !o[id] })) });
  const { token, curve, clusters, holding } = state;
  const { amountUsd } = m;                    // в «Holding» — цена монет на руках
  const buying = holding === undefined;
  // При переключении на руках столько, сколько купили бы на эту сумму.
  const bought = m.curves && m.decimals !== null ? buy(m.curves, state.amountUsd) : null;
  const proof = state.proof && sameRequest(state.proof, amountUsd, m.x) ? state.proof : undefined;
  // Объяснение другой суммы не показываем: в тексте её цифры. Статусы обещаний от суммы не зависят (ADR-0012).
  const stale = !!state.explain && state.explain.amountUsd !== state.amountUsd;
  const post = state.explain?.post;
  const sharing = !!state.share && !state.share.error;
  let simulated = 'Not run yet';
  if (proof?.error) simulated = `Source error: ${proof.error.message}`;
  else if (proof && !proof.data) simulated = 'Running the simulation…';
  else if (proof?.data && !proof.data.ok) simulated = proof.data.reason;
  else if (proof?.data?.ok) simulated = proof.data.leftUsd === null ? 'Sum unknown' : `The simulation leaves ${usd(proof.data.leftUsd)}`;
  let explained = 'Writing…';
  if (stale) explained = 'Written for another amount';
  else if (state.explain?.error) explained = `Source error: ${state.explain.error.message}`;
  else if (state.explain?.data) explained = state.explain.data.by === 'ai' ? 'Written by AI' : 'Written from a template';
  const curveError = m.noMarket ? undefined : curve.error?.message;
  // «Кластеры ещё не проанализированы» (INVALID_INPUT) — не отказ: цифры пока из кривой.
  const failed = (answerFor(state, amountUsd, m.x) ?? answerFor(state, amountUsd, m.base))?.error;
  const quoteError = failed?.code !== 'INVALID_INPUT' ? failed?.message : undefined;
  const share = <button type="button" className="ghost" disabled={sharing} onClick={onShare}>Share</button>;
  const planOpen = buying && state.fixUsd !== undefined && !state.fixClosed;
  // Продать нельзя или монеты уже на руках — покупку не предлагаем: ни кнопки, ни плана с суммами.
  const fixButton = buying && !m.unsellable && (
    <button type="button" className="fill" aria-expanded={planOpen}
      // Safari кнопку по клику не фокусирует, а панели нужно знать, куда вернуть фокус.
      onClick={(event) => { event.currentTarget.focus(); onFix(); }}>Fix this trade</button>
  );
  return (
    <>
    <div className="sheet">
      <Phrase coinType={coinType} symbol={m.info?.symbol || 'Token'} amountUsd={state.amountUsd} onMove={move}
        tokens={holding} onTokens={onHolding}
        onMode={!buying ? () => onHolding(undefined) : bought === null ? undefined : () => onHolding(bought)}
        sellable={m.dead ? false : token.data && token.data.sellable.status !== 'unknown' && !curve.error ? true : undefined}>
        {buying && <>
          {share}
          {sharing && <span role="status">Making the card…</span>}
          {state.share?.error && (
            <Notice kind={UNKNOWN.includes(state.share.error.code) ? 'unknown' : 'error'} reason={state.share.error.message} />
          )}
        </>}
      </Phrase>
      {post && <Tweet post={post} />}
      <div className="canvas">
        <div className="then">
          <Answer verdict={m.verdict} dead={m.dead} answer={m.answer} amountUsd={amountUsd} checking={!clusters.error}
            error={curve.error?.message} noMarket={m.noMarket} holding={!buying} onOutcome={onOutcome}>
            {fixButton}
          </Answer>
          <Risks risks={m.risks} dead={m.dead} level={m.verdict?.level}
            onOpen={(id) => setOpen((o) => ({ ...o, [id]: true }))} />
        </div>
        {/* Продать нельзя — исходов, графика и сценария нет: все их суммы — суммы выхода. */}
        {!m.unsellable && (
          <>
            <Ways outcomes={m.outcomes} shown={m.answer.shown!} pricing={!m.curves && !curve.error} loading={!m.counted && !clusters.error} onOutcome={onOutcome} />
            <Chart curves={m.curves} error={curve.error?.message} noMarket={m.noMarket} liquidity={token.data?.liquidity}
              amountUsd={amountUsd} outcomes={m.outcomes} shown={m.answer.shown!}
              shieldPct={planOpen ? limits.slippagePct : undefined} holding={holding} onOutcome={onOutcome} />
          </>
        )}
        {buying && <AmountSlider {...m.slider} amountUsd={amountUsd} onMove={move} />}
        {!m.unsellable && (
          <Scenario outcomes={m.outcomes} shown={m.answer.shown!} report={m.counted} onOutcome={onOutcome}>
            {buying && quoteError !== undefined && <Notice kind="error" reason={`No exact quote, the numbers come from the price curve. ${quoteError}`} />}
          </Scenario>
        )}
        {fixButton && <div className="act">{fixButton}</div>}
      </div>
      {post && post.claims.length > 0 && <Claims data={state.explain?.data?.claims} claims={post.claims} error={state.explain?.error?.message} />}
      <div className="proof">
        <Row {...row('holders')} {...m.rows.holders} question="Who can sell before you">
          <div className="two">
            <ClusterList report={m.report} error={clusters.error?.message} decimals={m.decimals} valueLoading={m.valueLoading}
              valueStamp={m.curves?.stamp} sellers={m.sellers} />
            <ClusterGraph report={clusters.data} error={clusters.error?.message} />
          </div>
        </Row>
        <Row {...row('money')} {...m.rows.money} question="How much money holds the price">
          <div className="two">
            <Pools report={token.data?.liquidity} error={token.error?.message}
              curves={m.noMarket ? null : m.curves} curvesError={curveError}
              lp={token.data?.lp} volume={token.data?.volume} />
            {buying && <Entry report={token.data?.liquidity} error={token.error?.message} />}
          </div>
        </Row>
        <Row {...row('rights')} {...m.rows.rights} question="What the creator can do">
          <p className="fine">Coin address: <code>{coinType}</code></p>
          <TokenRights data={token.data} error={token.error?.message} />
        </Row>
        {buying && <>
          <Row {...row('proof')} question="Check against live network state" answer={simulated}>
            <LiveProof
              asked={proof !== undefined}
              waiting={!m.queueReady}
              amountUsd={amountUsd}
              seller={m.x.source === 'cluster' ? 'the linked wallets' : m.x.source === 'holder' ? (clusters.data?.largestHolder?.scannedAt ? 'the largest holder' : 'the largest holder among analysed wallets') : `${m.x.supplyPct}% of supply`}
              data={proof?.data}
              error={proof?.error?.message}
              onCheck={onCheck}
            />
          </Row>
          <Row {...row('explain')} question="Explanation" answer={explained}>
            {stale ? (
              <Card title="Explanation">
                <Button onClick={onExplain}>Explain this amount</Button>
              </Card>
            ) : (
              <Explain data={state.explain?.data} error={state.explain?.error?.message} level={m.verdict?.level} />
            )}
          </Row>
        </>}
      </div>
    </div>
    {/* Раз открытую панель не убираем, только прячем: подпись и digest живут внутри неё. */}
    {state.fixUsd !== undefined && !m.unsellable && (
      <FixTrade curve={m.curves} error={curve.error?.message} errorKind={m.noMarket ? 'unknown' : 'error'}
        blocked={noSafeAmount(m.slider.safety, m.slider.sellFirst)}
        amountUsd={state.fixUsd} limits={limits} onLimits={setLimits}
        token={{ symbol: m.info?.symbol || 'tokens', decimals: m.decimals }}
        open={planOpen} onClose={onClose} />
    )}
    </>
  );
}
