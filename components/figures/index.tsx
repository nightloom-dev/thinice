// Цифры карточки и названия причин вердикта (SPEC §11.3, §12). Только показывает: считают lib/verdict и lib/curve.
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

/** Продать нельзя — суммы выхода и предела входа не показываем. */
export const CantSell = () => <Badge kind="danger" word="Can’t be sold" />;

type IceHoldsProps = Pick<CurveResponse, 'iceHoldsUsd' | 'stamp'> & { unsellable?: boolean; sellFirst?: boolean };

/** `sellFirst` — вердикт не solid: порог чужих продаж не учитывает, поэтому называем условие. Подпись из SPEC §12 не меняется. */
export function IceHolds({ iceHoldsUsd, stamp, unsellable, sellFirst }: IceHoldsProps) {
  return (
    <Figure label="Ice holds up to" stamp={stamp}>
      {unsellable ? <CantSell /> : iceHoldsUsd === null ? (
        <>
          <strong>Ice doesn&apos;t hold</strong>
          <p>Even the smallest entry loses too much if price returns, usually because of the pool fee.</p>
        </>
      ) : (
        <>
          <strong>{usdFloor(iceHoldsUsd)}</strong>
          {sellFirst && <p>If you sell first</p>}
        </>
      )}
    </Figure>
  );
}
