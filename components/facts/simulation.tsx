// Строка Simulation: наша формула против сети на том же пуле, с номером чекпоинта (SPEC §6.4).
import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { iceState, shortAddress, usd } from '../ink/pen.ts';
import type { FactRow } from '../ink/lists.tsx';
import { sameRequest, type ScreenState } from '../token-screen/model';
import { BLANK, Explorer, type FactProps, NOT_CHECKED, Source } from './parts.tsx';

const cents = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** Симуляция ровно для суммы и продавца на экране; ответ про другие не годится. */
const proofOf = ({ proof, amountUsd }: ScreenState, { x }: FactProps['m']) =>
  (proof && sameRequest(proof, amountUsd, x) ? proof : undefined);

export function simulationFact({ state, m }: FactProps): Pick<FactRow, 'says' | 'truth' | 'state' | 'none' | 'waiting'> {
  const proof = proofOf(state, m);
  // До симуляции — сумма по кривой. Ещё считаем — пустая строка той же высоты: «no sum» сказать рано.
  const counting = m.valueLoading || (!m.counted && !state.clusters.error);
  const none = counting ? BLANK : 'Our formula has no sum for this outcome';
  const says = m.formulaUsd === null ? none : `Our formula says ${usd(m.formulaUsd)}`;
  const { data } = proof ?? {};
  if (!data?.ok || data.curveUsd === null) return { says, waiting: !!proof && !data && !proof.error, none: proof ? undefined : 'not run yet' };
  // Формула наша, но здесь проверяют её саму: черта и значит «посчитали неверно».
  // Жест — по размеру расхождения: сеть дала больше формулы — формула ошиблась так же.
  const agreed = data.leftUsd === null ? null : data.curveUsd - Math.abs(data.curveUsd - data.leftUsd);
  return {
    says: `Our formula says ${cents(data.curveUsd)}`,
    ...(agreed !== null && { truth: `the network says ${cents(data.leftUsd!)}`, state: iceState(data.curveUsd, agreed) }),
  };
}

export function Simulation({ state, m, onCheck }: FactProps & { onCheck: () => void }) {
  const proof = proofOf(state, m);
  const { data, error } = proof ?? {};
  const running = !!proof && !data && !error;
  const done = data?.ok ? data : undefined;
  let status = BLANK;
  if (!m.queueReady) status = 'Checking linked wallets…';
  else if (running) status = 'Running the simulation…';
  else if (error) status = `${NOT_CHECKED}. ${error.message}`;
  else if (data && !data.ok) status = `${NOT_CHECKED}. ${data.reason}`;

  let seller = m.partial ? 'the linked wallets we found' : 'the linked wallets';
  if (m.x.source === 'preset') seller = `${m.x.supplyPct}% of supply`;
  else if (m.x.source === 'holder') seller = state.clusters.data?.largestHolder?.scannedAt ? 'the largest holder' : 'the largest holder among analysed wallets';

  // Ждём — пусто, ответили без числа — «Not checked».
  const none = running ? BLANK : NOT_CHECKED;
  const sum = (n?: number | null) => (n == null ? none : cents(n));
  const gap = done && done.curveUsd !== null && done.leftUsd !== null ? Math.abs(done.curveUsd - done.leftUsd) : null;
  return (
    <section className="detail" aria-label="Live simulation" aria-busy={running}>
      <p>For {usd(state.amountUsd)}, with {seller} sold first</p>
      <div className="strip-go">
        <Button disabled={!m.queueReady || running} onClick={onCheck}>Check against live network state</Button>
        <span role="status">{status}</span>
      </div>
      {/* До запуска показывать нечего. Список стоит под кнопкой: появится — кнопка останется на месте. */}
      {proof && <>
        <ul className="sums">
          <li>Our formula, same pool <b>{sum(done?.curveUsd)}</b></li>
          <li>The network {done?.leftUsd == null ? <b>{none}</b> : <Pen size="value">{cents(done.leftUsd)}</Pen>}</li>
          <li>Difference <b>{sum(gap)}</b></li>
          <li>Checkpoint <span>{done ? done.checkpoint.toLocaleString('en-US') : none}</span></li>
          <li>Pool <span>{done ? <Explorer kind="object" id={done.pool}>{shortAddress(done.pool)}</Explorer> : none}</span></li>
        </ul>
        <Source stamp={done && { source: 'Sui GraphQL simulation', at: done.at }} />
      </>}
    </section>
  );
}
