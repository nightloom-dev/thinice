import { type ReactNode, useState } from 'react';
import type { Check } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { FactList, type FactRow } from '../ink/lists.tsx';
import { cx } from '../ink/pen.ts';
import type { ScreenState } from '../token-screen/model';
import { CoinType } from '../ui';
import { Contract, contractAnswer } from './contract.tsx';
import { Explanation } from './explanation.tsx';
import { HeldHolders, holdersAnswer } from './holders.tsx';
import { BLANK, type FactProps, short } from './parts.tsx';
import { Pool, poolAnswer, poolChecks } from './pool.tsx';
import { Simulation, simulationFact } from './simulation.tsx';

export type FactId = 'holders' | 'pool' | 'contract' | 'simulation';

interface Props extends FactProps {
  coinType: string;
  open?: string | null;
  onOpen: (id: string | null) => void;
  shown: readonly string[];
  onToggle: (id: string) => void;
  onCheck: () => void;
  onExplain: () => void;
  onRetry: () => void;
}

const unknown = (checks: Check[]) => checks.some(({ status }) => status === 'unknown');

/** A retry won't help in two cases: LP is checked only on Cetus, and the source doesn't report the main pool's fee. */
function poolUnsure(state: ScreenState) {
  const report = state.token.data?.liquidity;
  const main = report?.pools.find(({ address }) => address === report.mainPool);
  const final = (id: Check['id']) => !!main && ((id === 'lp' && main.dex !== 'cetus') || (id === 'pool_fee' && main.feePct === null));
  return unknown(poolChecks(state).filter(({ id }) => !final(id)));
}

function Retry({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const [seen, setSeen] = useState(failed);
  if (failed && !seen) setSeen(true);
  if (!failed && !seen) return null;
  return (
    <div className={cx('btns after', !failed && 'is-empty')}>
      <Button size="sm" onClick={(event) => {
        event.currentTarget.closest('.ti-fact')!.querySelector<HTMLElement>('[aria-expanded]')!.focus({ preventScroll: true });
        onRetry();
      }}>Try again</Button>
    </div>
  );
}

export function Facts({ coinType, state, m, open, onOpen, shown, onToggle, onCheck, onExplain, onRetry }: Props) {
  const { token, clusters, curve, holding } = state;
  const { counted, curves } = m;
  const pools = token.data?.liquidity.pools ?? [];
  const asking = !token.data && !token.error;
  const counting = !counted && !clusters.error;
  const checked = counted && counted.check.status !== 'unknown';
  const buying = holding === undefined;
  const pool = poolAnswer(m);
  const withRetry = (detail: ReactNode, failed: boolean) => <>{detail}<Retry failed={failed} onRetry={onRetry} /></>;
  const rows: (FactRow & { id: FactId })[] = [
    {
      id: 'holders', name: 'Holders', waiting: counting,
      plain: true, small: true, says: checked ? `${counted.analysedWallets} wallets checked` : counting ? BLANK : '',
      ...holdersAnswer(m, clusters.error?.message),
      detail: withRetry(<HeldHolders {...{ coinType, state, m, shown, onToggle }} />, !counting && !checked),
    },
    {
      id: 'pool', name: 'Pool', waiting: asking || (!curves && !curve.error), ...(!asking && pool),
      // The source failed: zero would be false.
      plain: !pools.length, says: pools.length ? short(token.data!.liquidity.tvlUsd) : asking ? BLANK : 'Not reported',
      who: 'Trackers show',
      detail: withRetry(<Pool state={state} m={m} />, !!token.error || poolUnsure(state) || (!!(curves || curve.error) && !pool.truth)),
    },
    {
      id: 'contract', name: 'Contract', waiting: asking, ...contractAnswer(token.data),
      plain: true, small: true, says: <CoinType>{coinType.split('::')[0]!}</CoinType>,
      detail: withRetry(<Contract coinType={coinType} state={state} />,
        !!token.error || (!!token.data && unknown([...token.data.rights.checks, token.data.sellable]))),
    },
    ...(buying ? [{ id: 'simulation' as const, name: 'Simulation', small: true, ...simulationFact({ state, m }, open === 'simulation'), detail: <Simulation state={state} m={m} onCheck={onCheck} /> }] : []),
  ];
  return (
    <>
      <FactList about={coinType} rows={rows} open={open} onOpen={onOpen} />
      {buying && <Explanation state={state} m={m} onExplain={onExplain} />}
    </>
  );
}
