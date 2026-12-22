// Экран токена сверху вниз (SPEC §12). Всё приходит аргументом.
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { QueueSource } from '../../src/contracts';
import { Claims } from '../claims';
import { ClusterGraph } from '../cluster-graph';
import { ClusterList } from '../clusters';
import { Entry } from '../entry';
import { Explain } from '../explain';
import { VerdictFigures } from '../figures';
import { Pools } from '../pools';
import { LiveProof } from '../proof';
import { TokenRights } from '../rights';
import { AmountSlider } from '../slider';
import { SmartInput, UNKNOWN } from '../smart-input';
import { FixTrade } from '../swap';
import { Button, Card, Notice } from '../ui';
import { answerFor, model, sameRequest, type ScreenState } from './model';

export interface ViewProps {
  coinType: string;
  state: ScreenState;
  onAmount: (amountUsd: number) => void;
  onSettled: (amountUsd: number) => void;
  onSource: (source: QueueSource) => void;
  onCheck: () => void;
  onFix: () => void;
  onShare: () => void;
  onExplain: () => void;
}

export function TokenView({ coinType, state, onAmount, onSettled, onSource, onCheck, onFix, onShare, onExplain }: ViewProps) {
  const m = model(state);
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
  return (
    <>
      <SmartInput />
      <h1>{m.info?.symbol || 'Token'}</h1>
      <code>{coinType}</code>
      <VerdictFigures
        verdict={m.verdict}
        curve={m.curves}
        exit={m.exit}
        quoted={m.exact !== undefined}
        error={curve.error?.message}
        errorKind={m.noMarket ? 'unknown' : 'error'}
        clusters={m.counted}
        clustersError={clusters.error?.message}
        queueUnknown={m.tokenSettled && m.decimals === null ? 'Token decimals are unknown, so coin amounts cannot be converted.' : undefined}
        source={m.source}
        onSourceChange={onSource}
      />
      {quoteError !== undefined && <Notice kind="error" reason={`No exact quote, the numbers come from the price curve. ${quoteError}`} />}
      <AmountSlider
        // До ответа о правах лёд не рисуем: без проверок он был бы треснувшим.
        curves={m.noMarket ? null : m.tokenSettled ? m.curves : undefined}
        error={curveError}
        checks={m.checks}
        clusterTokens={m.clusterTokens}
        clustersSupplyPct={m.clustersSupplyPct}
        exact={m.exact}
        judged={m.judged}
        amountUsd={amountUsd}
        onAmount={onAmount}
        onSettled={onSettled}
      />
      <div className="examples">
        <Button primary aria-expanded={state.fixUsd !== undefined} onClick={onFix}>Fix this trade</Button>
        <Button disabled={sharing} onClick={onShare}>Share</Button>
        {sharing && <span role="status">Making the card…</span>}
      </div>
      {state.share?.error && (
        <Notice kind={UNKNOWN.includes(state.share.error.code) ? 'unknown' : 'error'} reason={state.share.error.message} />
      )}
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
      <ClusterGraph report={clusters.data} error={clusters.error?.message} />
      <ClusterList report={m.report} error={clusters.error?.message} decimals={m.decimals} valueLoading={m.valueLoading}
        valueStamp={m.curves?.stamp} />
      <TokenRights data={token.data} error={token.error?.message} />
      <Pools report={token.data?.liquidity} error={token.error?.message}
        curves={m.noMarket ? null : m.curves} curvesError={curveError}
        lp={token.data?.lp} volume={token.data?.volume} />
      <Entry report={token.data?.liquidity} error={token.error?.message} />
      {stale ? (
        <Card title="Explanation">
          <Button onClick={onExplain}>Explain this amount</Button>
        </Card>
      ) : (
        <Explain data={state.explain?.data} error={state.explain?.error?.message} checkedAt={checkedAt} />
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
    </>
  );
}
