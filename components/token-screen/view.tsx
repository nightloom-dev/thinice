// Экран токена сверху вниз (SPEC §12). Всё приходит аргументом.
import type { QueueSource } from '../../src/contracts';
import { ClusterGraph } from '../cluster-graph';
import { ClusterList } from '../clusters';
import { Entry } from '../entry';
import { VerdictFigures } from '../figures';
import { Pools } from '../pools';
import { LiveProof } from '../proof';
import { TokenRights } from '../rights';
import { AmountSlider } from '../slider';
import { SmartInput } from '../smart-input';
import { FixTrade } from '../swap';
import { Button, Notice } from '../ui';
import { model, sameRequest, type ScreenState } from './model';

export interface ViewProps {
  coinType: string;
  state: ScreenState;
  onAmount: (amountUsd: number) => void;
  onSettled: (amountUsd: number) => void;
  onSource: (source: QueueSource) => void;
  onCheck: () => void;
  onFix: () => void;
}

export function TokenView({ coinType, state, onAmount, onSettled, onSource, onCheck, onFix }: ViewProps) {
  const m = model(state);
  const { token, curve, clusters, stress, amountUsd } = state;
  const proof = state.proof && sameRequest(state.proof, amountUsd, m.x) ? state.proof : undefined;
  const curveError = m.noMarket ? undefined : curve.error?.message;
  // «Кластеры ещё не проанализированы» (INVALID_INPUT) — не отказ: цифры пока из кривой.
  const quoteError = stress && sameRequest(stress, amountUsd, m.x) && stress.error?.code !== 'INVALID_INPUT'
    ? stress.error?.message : undefined;
  return (
    <>
      <SmartInput />
      <h1>{m.info?.symbol || 'Token'}</h1>
      <code>{coinType}</code>
      <VerdictFigures
        verdict={m.verdict}
        curve={m.curves}
        exit={m.exit}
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
        amountUsd={amountUsd}
        onAmount={onAmount}
        onSettled={onSettled}
      />
      <Button primary aria-expanded={state.fixUsd !== undefined} onClick={onFix}>Fix this trade</Button>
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
        curves={m.noMarket ? null : m.curves} curvesError={curveError} />
      <Entry report={token.data?.liquidity} error={token.error?.message} />
    </>
  );
}
