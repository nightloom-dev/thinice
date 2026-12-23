// Экран токена сверху вниз по макету (ADR-0027, docs/design/DESIGN.md). Всё приходит аргументом.
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { QueueSource } from '../../src/contracts';
import { Answer, Risks } from '../answer';
import { Claims } from '../claims';
import { ClusterGraph } from '../cluster-graph';
import { ClusterList } from '../clusters';
import { Entry } from '../entry';
import { Explain } from '../explain';
import { VerdictFigures } from '../figures';
import { Pools } from '../pools';
import { Phrase } from '../phrase';
import { LiveProof } from '../proof';
import { TokenRights } from '../rights';
import { AmountSlider, useMove } from '../slider';
import { UNKNOWN } from '../smart-input';
import { FixTrade } from '../swap';
import { Button, Card, Notice } from '../ui';
import { answerFor, model, sameRequest, type Outcome, type ScreenState } from './model';

export interface ViewProps {
  coinType: string;
  state: ScreenState;
  onAmount: (amountUsd: number) => void;
  onSettled: (amountUsd: number) => void;
  onSource: (source: QueueSource) => void;
  onOutcome: (outcome: Outcome) => void;
  onCheck: () => void;
  onFix: () => void;
  onShare: () => void;
  onExplain: () => void;
}

export function TokenView({ coinType, state, onAmount, onSettled, onSource, onOutcome, onCheck, onFix, onShare, onExplain }: ViewProps) {
  const m = model(state);
  const move = useMove(onAmount, onSettled);
  const { token, curve, clusters, amountUsd } = state;
  const proof = state.proof && sameRequest(state.proof, amountUsd, m.x) ? state.proof : undefined;
  // Объяснение другой суммы не показываем: в тексте её цифры. Статусы обещаний от суммы не зависят (ADR-0012).
  const stale = !!state.explain && state.explain.amountUsd !== amountUsd;
  const post = state.explain?.post;
  const checkedAt = token.data?.rights.stamp.at;
  const sharing = !!state.share && !state.share.error;
  const curveError = m.noMarket ? undefined : curve.error?.message;
  // «Кластеры ещё не проанализированы» (INVALID_INPUT) — не отказ: цифры пока из кривой.
  const failed = answerFor(state, amountUsd, m.x)?.error;
  const quoteError = failed?.code !== 'INVALID_INPUT' ? failed?.message : undefined;
  const share = <button type="button" className="ghost" disabled={sharing} onClick={onShare}>Share</button>;
  const fixButton = (
    <button type="button" className="fill" aria-expanded={state.fixUsd !== undefined} onClick={onFix}>Fix this trade</button>
  );
  return (
    <div className="sheet">
      <Phrase coinType={coinType} symbol={m.info?.symbol || 'Token'} amountUsd={amountUsd} onMove={move}
        sellable={m.dead ? false : token.data && token.data.sellable.status !== 'unknown' && !curve.error ? true : undefined}>
        {share}
        {sharing && <span role="status">Making the card…</span>}
        {state.share?.error && (
          <Notice kind={UNKNOWN.includes(state.share.error.code) ? 'unknown' : 'error'} reason={state.share.error.message} />
        )}
      </Phrase>
      <div className="canvas">
        <div className="then">
          <Answer verdict={m.verdict} dead={m.dead} answer={m.answer} amountUsd={amountUsd} checking={!clusters.error}
            error={curve.error?.message} noMarket={m.noMarket} quoted={m.quoted} onOutcome={onOutcome}>
            {fixButton}
          </Answer>
          <Risks risks={m.risks} dead={m.dead} level={m.verdict?.level} />
        </div>
        {/* Место графика и исходов: пока здесь прежние три цифры. */}
        <div className="figures">
          <VerdictFigures
            curve={m.curves}
            exit={m.exit}
            quoted={m.quoted}
            error={curve.error?.message}
            errorKind={m.noMarket ? 'unknown' : 'error'}
            clusters={m.counted}
            clustersError={clusters.error?.message}
            queueUnknown={m.tokenSettled && m.decimals === null ? 'Token decimals are unknown, so coin amounts cannot be converted.' : undefined}
            source={m.source}
            onSourceChange={onSource}
          />
          {quoteError !== undefined && <Notice kind="error" reason={`No exact quote, the numbers come from the price curve. ${quoteError}`} />}
        </div>
        <AmountSlider {...m.slider} amountUsd={amountUsd} onMove={move} />
        <div className="act">{fixButton}</div>
      </div>
      <div className="proof page">
        {/* Открытый блок не убираем: подпись и digest живут внутри него. */}
        {state.fixUsd !== undefined && (
          <FixTrade curve={m.curves} error={curve.error?.message} errorKind={m.noMarket ? 'unknown' : 'error'}
            amountUsd={state.fixUsd} token={{ symbol: m.info?.symbol || 'tokens', decimals: m.decimals }} />
        )}
        <LiveProof
          asked={proof !== undefined}
          waiting={!m.queueReady}
          amountUsd={amountUsd}
          data={proof?.data}
          error={proof?.error?.message}
          onCheck={onCheck}
        />
        <div id="p-holders" className="list">
          <ClusterGraph report={clusters.data} error={clusters.error?.message} />
          <ClusterList report={m.report} error={clusters.error?.message} decimals={m.decimals} valueLoading={m.valueLoading}
            valueStamp={m.curves?.stamp} />
        </div>
        <div id="p-rights">
          <TokenRights data={token.data} error={token.error?.message} />
        </div>
        <div id="p-money" className="list">
          <Pools report={token.data?.liquidity} error={token.error?.message}
            curves={m.noMarket ? null : m.curves} curvesError={curveError}
            lp={token.data?.lp} volume={token.data?.volume} />
          <Entry report={token.data?.liquidity} error={token.error?.message} />
        </div>
        {stale ? (
          <Card title="Explanation">
            <Button onClick={onExplain}>Explain this amount</Button>
          </Card>
        ) : (
          <Explain data={state.explain?.data} error={state.explain?.error?.message} level={m.verdict?.level} />
        )}
        {post && (
          <>
            {post.truncated && (
              <p role="status">The post is longer than {AI_MAX_CHARS.toLocaleString('en-US')} characters. Only its beginning was read.</p>
            )}
            <Claims data={state.explain?.data?.claims} error={state.explain?.error?.message}
              stamp={checkedAt ? { source: 'Checks on this screen', at: checkedAt } : undefined} />
          </>
        )}
      </div>
    </div>
  );
}
