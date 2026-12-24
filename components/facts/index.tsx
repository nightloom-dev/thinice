// «A tracker says / we checked» (DESIGN.md «Факты»): слева печать — что видно в трекере, справа пером — что нашли мы.
// Доказательства — внутри строк, под ними Explanation. Данные и открытая строка приходят аргументом.
import { FactList, type FactRow } from '../ink/lists.tsx';
import { CoinType } from '../ui';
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
  const asking = !token.data && !token.error;
  const counting = !counted && !clusters.error;
  const checked = counted && counted.check.status !== 'unknown';
  const buying = holding === undefined;
  const rows: (FactRow & { id: FactId })[] = [
    {
      id: 'holders', name: 'Holders', waiting: counting, ...holdersAnswer(m, clusters.error?.message),
      // Счёт наш, а не трекера: черта читалась бы как «посчитали неверно». Проверить не удалось — причина справа.
      plain: true, small: true, says: checked ? `${counted.analysedWallets} wallets checked` : counting ? BLANK : '',
      detail: <Holders {...{ coinType, state, m, shown, onToggle }} />,
    },
    {
      // Без ответа о монете нет ни TVL, ни проверок: перо зачеркнуло бы пустое место.
      id: 'pool', name: 'Pool', waiting: asking || (!curves && !curve.error), ...(!asking && poolAnswer(m)),
      // Источник отказал — «Not reported»: ноль был бы неправдой, а зачёркивать тут нечего.
      plain: !pools.length, says: pools.length ? short(token.data!.liquidity.tvlUsd) : asking ? BLANK : 'Not reported',
      detail: <Pool state={state} m={m} />,
    },
    {
      id: 'contract', name: 'Contract', waiting: asking, ...contractAnswer(token.data),
      small: true, says: <CoinType>{coinType.split('::')[0]!}</CoinType>,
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
