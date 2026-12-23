// «A tracker says / we checked» (DESIGN.md «Факты»): слева печать — что видно в трекере, справа пером — что нашли мы.
// Доказательства — внутри строк, под ними Explanation. Данные и открытая строка приходят аргументом.
import { FactList, type FactRow } from '../ink/lists.tsx';
import { Contract, contractAnswer } from './contract.tsx';
import { Explanation } from './explanation.tsx';
import { Holders, holdersAnswer } from './holders.tsx';
import { BLANK, type FactProps, short } from './parts.tsx';
import { Pool, poolAnswer } from './pool.tsx';
import { Simulation, simulationFact } from './simulation.tsx';

export type FactId = 'holders' | 'pool' | 'contract' | 'simulation';

interface Props extends FactProps {
  coinType: string;
  open?: string | null;
  onOpen: (id: string | null) => void;
  shown: readonly string[];            // события, которые уже на графике
  onToggle: (id: string) => void;
  onCheck: () => void;
  onExplain: () => void;
}

export function Facts({ coinType, state, m, open, onOpen, shown, onToggle, onCheck, onExplain }: Props) {
  const { token, clusters, curve, holding } = state;
  const { counted, curves } = m;
  const pools = token.data?.liquidity.pools ?? [];
  // Ждём — пусто, источник отказал — «Not reported»: ноль был бы неправдой.
  const says = (known: string | false | undefined, waiting: boolean) => known || (waiting ? BLANK : 'Not reported');
  const asking = !token.data && !token.error;
  const counting = !counted && !clusters.error;
  const buying = holding === undefined;
  const rows: (FactRow & { id: FactId })[] = [
    {
      id: 'holders', name: 'Holders', waiting: counting, ...holdersAnswer(m),
      says: says(counted && counted.check.status !== 'unknown' && `${counted.analysedWallets} analysed`, counting),
      detail: <Holders {...{ coinType, state, m, shown, onToggle }} />,
    },
    {
      id: 'pool', name: 'Pool', waiting: !curves && !curve.error, ...poolAnswer(m),
      says: says(pools.length > 0 && short(token.data!.liquidity.tvlUsd), asking),
      detail: <Pool state={state} m={m} />,
    },
    {
      id: 'contract', name: 'Contract', waiting: asking, ...contractAnswer(token.data),
      says: says(pools.length > 0 && `${short(pools.reduce((sum, pool) => sum + pool.volume24hUsd, 0))} a day`, asking),
      detail: <Contract coinType={coinType} state={state} />,
    },
    // Симуляция и объяснение — про покупку: в «Holding» их нет.
    ...(buying ? [{ id: 'simulation' as const, name: 'Simulation', ...simulationFact({ state, m }), detail: <Simulation state={state} m={m} onCheck={onCheck} /> }] : []),
  ];
  return (
    <>
      <FactList about={coinType} rows={rows} open={open} onOpen={onOpen} />
      {buying && <Explanation state={state} m={m} onExplain={onExplain} />}
    </>
  );
}
