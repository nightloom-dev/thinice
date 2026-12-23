// Вердикт одной фразой и цифры карточки (SPEC §11.3, §12). Только показывает: считают lib/verdict и lib/curve.
import type { ReactNode } from 'react';
import type { CurveResponse, Verdict } from '../../src/contracts';
import { Badge, StampLabel, usdFloor } from '../ui';

export const REASON_NAMES: Record<Verdict['reason']['checkId'], string> = {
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
