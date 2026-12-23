// Вердикт одной фразой и три цифры (SPEC §12, §6.2, §6.3). Только показывает: считают lib/verdict и lib/curve.
import type { ReactNode } from 'react';
import { QUEUE_PRESETS_PCT } from '../../lib/thresholds';
import type { ClusterReport, CurveResponse, QueueSource, StressResponse, Verdict } from '../../src/contracts';
import { Badge, Card, NO_QUEUE_QUOTE, NO_SELL_ROUTE, Notice, Skeleton, StampLabel, usd, usdFloor, utc } from '../ui';

const REASON_NAMES: Record<Verdict['reason']['checkId'], string> = {
  mint: 'Mint rights',
  freeze: 'Freeze rights',
  upgrade: 'Upgrade rights',
  sellable: 'Selling',
  clusters: 'Linked wallets',
  entry: 'Entry timing',
  pool_fee: 'Pool fee',
  lp: 'Liquidity ownership',
  volume: 'Trading volume',
  exit: 'Exit price',
  queue: 'Exit queue',
};

/** Значение <option> обратно в источник очереди; кластер без id — крупнейший. */
export function toQueueSource(value: string): QueueSource {
  if (value === 'holder') return { source: 'holder' };
  const supplyPct = QUEUE_PRESETS_PCT.find((pct) => String(pct) === value);
  return supplyPct === undefined ? { source: 'cluster' } : { source: 'preset', supplyPct };
}

interface Props {
  verdict?: Verdict;                                        // нет — загрузка
  curve?: Pick<CurveResponse, 'iceHoldsUsd' | 'stamp'>;     // нет — загрузка
  exit?: StressResponse;                                    // расчёт по кривой или /api/stress; нет — загрузка
  quoted?: boolean;                                         // exit — из /api/stress
  error?: string;                                           // цен нет: причина
  errorKind?: 'unknown' | 'error';                          // unknown — рынка нет
  queueUnknown?: string;                                    // почему очередь за монетами не посчитать
  clusters?: ClusterReport;                                 // нет ни отчёта, ни ошибки — считаются
  clustersError?: string;
  source: QueueSource;
  onSourceChange: (source: QueueSource) => void;
}

export function Figure({ label, stamp, children }: { label: string; stamp: CurveResponse['stamp']; children: ReactNode }) {
  return (
    <div className="figure" role="group" aria-label={label}>
      <p>{label}</p>
      {children}
      <StampLabel stamp={stamp} />
    </div>
  );
}

export function IceHolds({ iceHoldsUsd, stamp }: Pick<CurveResponse, 'iceHoldsUsd' | 'stamp'>) {
  return (
    <Figure label="Ice holds up to" stamp={stamp}>
      {iceHoldsUsd === null ? (
        <>
          <strong>Ice doesn&apos;t hold</strong>
          <p>Even the smallest entry loses too much if price returns, usually because of the pool fee.</p>
        </>
      ) : (
        <strong>{usdFloor(iceHoldsUsd)}</strong>
      )}
    </Figure>
  );
}

/** `checking` — кластеры ещё считаются; на карточке и при их отказе — уже нет. */
export function VerdictPhrase({ verdict, checking, word }: { verdict: Verdict; checking: boolean; word?: 'No way out' }) {
  return (
    <div className="card" role="status" aria-label="Verdict">
      <div>
        <Badge kind={verdict.level} word={word} />
      </div>
      <p>
        <strong>{REASON_NAMES[verdict.reason.checkId]}:</strong> {verdict.reason.text}
      </p>
      {verdict.preliminary && (
        <p className="stamp">
          Preliminary verdict: {checking ? 'still checking linked wallets.' : 'linked wallets were not checked.'}
        </p>
      )}
    </div>
  );
}

const hasLinked = (report: ClusterReport) => report.clusters.some((c) => c.kind === 'linked');

function queueReason({ source, clusters, clustersError, queueUnknown, quoted }: Props) {
  if (queueUnknown !== undefined) return queueUnknown;
  if (source.source !== 'preset') {
    if (clustersError !== undefined) return clustersError;
    if (source.source === 'holder' && !clusters?.largestHolder) return 'No holder was found among analysed wallets.';
    if (source.source === 'cluster' && clusters && !hasLinked(clusters)) {
      return clusters.check.status === 'unknown' ? clusters.check.detail : 'No linked wallets found.';
    }
  }
  return quoted ? NO_QUEUE_QUOTE : 'The price curve does not cover this amount.';
}

export function VerdictFigures(props: Props) {
  const { verdict, curve, exit, quoted, error, errorKind = 'error', clusters, clustersError, source, onSourceChange } = props;
  const linked = !clusters || hasLinked(clusters);
  const holder = !clusters || clusters.largestHolder !== null;
  const scannedAt = clusters?.largestHolder?.scannedAt; // есть — держатель из полного обхода (ADR-0024)
  // Очередь по кластеру или держателю ещё неоткуда взять: это загрузка, а не unknown.
  const queueLoading = source.source !== 'preset' && !clusters && clustersError === undefined && exit?.queueUsd === null;
  const noneFound = clusters !== undefined && clusters.check.status !== 'unknown' && !hasLinked(clusters);
  return (
    <>
      {verdict ? (
        <VerdictPhrase verdict={verdict} checking={clustersError === undefined} />
      ) : (
        error === undefined && <Skeleton label="verdict" />
      )}
      <Card title="Your exit">
        {error !== undefined ? (
          <Notice kind={errorKind} reason={error} />
        ) : (
          <>
            {curve ? (
              <IceHolds {...curve} />
            ) : (
              <Skeleton label="ice limit" />
            )}
            {exit ? (
              <Figure label="You keep if price returns" stamp={exit.stamp}>
                {exit.returnedUsd === null ? (
                  <Notice kind="unknown" reason={quoted ? NO_SELL_ROUTE : 'The price curve does not cover this amount.'} />
                ) : (
                  <strong>{usd(exit.returnedUsd)}</strong>
                )}
                <p>If price returns to where it was before you bought</p>
              </Figure>
            ) : (
              <Skeleton label="your exit value" />
            )}
            <label>
              Who sells before you{' '}
              <select
                className="button"
                value={source.source === 'preset' ? String(source.supplyPct) : source.source}
                onChange={(event) => onSourceChange(toQueueSource(event.target.value))}
              >
                <option value="cluster" disabled={!linked}>Largest linked group</option>
                <option value="holder" disabled={!holder}>
                  {scannedAt ? `Largest holder · ${utc(scannedAt)}` : 'Largest among analysed wallets'}
                </option>
                {QUEUE_PRESETS_PCT.map((pct) => (
                  <option key={pct} value={String(pct)}>{`${pct}% of supply`}</option>
                ))}
              </select>
            </label>
            {exit && !queueLoading ? (
              <Figure label="You keep if linked wallets exit first" stamp={exit.stamp}>
                {exit.queueUsd === null ? (
                  <Notice kind="unknown" reason={queueReason(props)} />
                ) : (
                  <strong>{usd(exit.queueUsd)}</strong>
                )}
                {source.source !== 'cluster' && (
                  <p>
                    {noneFound && 'No linked wallets found. '}
                    Hypothetical: assumes{' '}
                    {source.source !== 'holder'
                      ? `${source.supplyPct}% of supply is sold`
                      : scannedAt ? 'the largest holder sells' : 'the largest holder among analysed wallets sells'}{' '}
                    before you.
                  </p>
                )}
              </Figure>
            ) : (
              <Skeleton label="exit queue" />
            )}
          </>
        )}
      </Card>
    </>
  );
}
