// «Facts / we checked» (DESIGN.md «Факты»): слева печать — что видно и без нас или даёт наша формула, справа пером — что нашли мы.
// Доказательства — внутри строк, под ними Explanation. Данные и открытая строка приходят аргументом.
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
  shown: readonly string[];            // события, которые уже на графике
  onToggle: (id: string) => void;
  onCheck: () => void;
  onExplain: () => void;
  onRetry: () => void;
}

const unknown = (checks: Check[]) => checks.some(({ status }) => status === 'unknown');

/**
 * Есть ли в строке Pool «Not checked», которому повтор может помочь. Не поможет он в двух случаях: LP проверяем только
 * у Cetus, а комиссию главного пула источник не сообщает. Остальные причины по ответу не различить — кнопка остаётся.
 */
function poolUnsure(state: ScreenState) {
  const report = state.token.data?.liquidity;
  const main = report?.pools.find(({ address }) => address === report.mainPool);
  const final = (id: Check['id']) => !!main && ((id === 'lp' && main.dex !== 'cetus') || (id === 'pool_fee' && main.feePct === null));
  return unknown(poolChecks(state).filter(({ id }) => !final(id)));
}

/** Повтор внутри строки, где есть «Not checked». Спросили заново, хоть и «Check again», — место под кнопкой остаётся, пока строка открыта: страница не прыгает. */
function Retry({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const [seen, setSeen] = useState(failed);
  if (failed && !seen) setSeen(true);
  if (!failed && !seen) return null;
  return (
    <div className={cx('btns after', !failed && 'is-empty')}>
      <Button size="sm" onClick={(event) => {
        // Кнопка исчезнет на время загрузки: фокус переходит на саму строку, экран при этом стоит.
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
      // Счёт наш, а не трекера: черта читалась бы как «посчитали неверно». Проверить не удалось — причина справа; нашли часть — слева.
      plain: true, small: true, says: checked ? `${counted.analysedWallets} wallets checked` : counting ? BLANK : '',
      ...holdersAnswer(m, clusters.error?.message),
      detail: withRetry(<HeldHolders {...{ coinType, state, m, shown, onToggle }} />, !counting && !checked),
    },
    {
      // Без ответа о монете нет ни TVL, ни проверок: перо зачеркнуло бы пустое место.
      id: 'pool', name: 'Pool', waiting: asking || (!curves && !curve.error), ...(!asking && pool),
      // Источник отказал — «Not reported»: ноль был бы неправдой, а зачёркивать тут нечего.
      plain: !pools.length, says: pools.length ? short(token.data!.liquidity.tvlUsd) : asking ? BLANK : 'Not reported',
      who: 'Trackers show',
      detail: withRetry(<Pool state={state} m={m} />, !!token.error || poolUnsure(state) || (!!(curves || curve.error) && !pool.truth)),
    },
    {
      id: 'contract', name: 'Contract', waiting: asking, ...contractAnswer(token.data),
      // Слева адрес, а не утверждение: зачёркнутый читался бы как неверный.
      plain: true, small: true, says: <CoinType>{coinType.split('::')[0]!}</CoinType>,
      detail: withRetry(<Contract coinType={coinType} state={state} />,
        !!token.error || (!!token.data && unknown([...token.data.rights.checks, token.data.sellable]))),
    },
    // Симуляция и объяснение — про покупку: в «Holding» их нет.
    ...(buying ? [{ id: 'simulation' as const, name: 'Simulation', small: true, ...simulationFact({ state, m }, open === 'simulation'), detail: <Simulation state={state} m={m} onCheck={onCheck} /> }] : []),
  ];
  return (
    <>
      <FactList about={coinType} rows={rows} open={open} onOpen={onOpen} />
      {buying && <Explanation state={state} m={m} onExplain={onExplain} />}
    </>
  );
}
