// Строка Simulation: наша формула против сети на том же пуле, с номером чекпоинта (SPEC §6.4).
import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { iceState, shortAddress, usd, usdSmall } from '../ink/pen.ts';
import type { FactRow } from '../ink/lists.tsx';
import { sameRequest, type ScreenState } from '../token-screen/model';
import { sellsFirst } from '../ui';
import { BLANK, Explorer, type FactProps, NOT_CHECKED } from './parts.tsx';

const cents = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** Симуляция ровно для суммы и продавца на экране; ответ про другие не годится. */
const proofOf = ({ proof, amountUsd }: ScreenState, { x }: FactProps['m']) =>
  (proof && sameRequest(proof, amountUsd, x) ? proof : undefined);

/** Кто в этой сумме продаёт раньше вас — словами исходов. Главная сумма экрана бывает про другой исход, поэтому продавца называем всегда. */
function sellerFirst({ state, m: { x, partial } }: FactProps) {
  if (x.source === 'preset') return sellsFirst(x.supplyPct);
  if (x.source === 'holder') {
    const { largestHolder: holder, clusters } = state.clusters.data!;
    if (clusters.some((c) => c.kind === 'creator' && c.wallets.includes(holder!.address))) return sellsFirst('creatorWallet');
    return sellsFirst('holder', !holder!.scannedAt);
  }
  // Связанная группа с долей 0% выпуска во фразу не идёт, как и в ответе экрана.
  if (!state.clusters.data!.clusters.some((c) => c.kind === 'linked' && c.supplyPct)) return sellsFirst('you');
  return partial ? 'linked wallets we found sell first' : sellsFirst('linked');
}

/** `open` — строка раскрыта: звать открыть её уже незачем. */
export function simulationFact({ state, m }: FactProps, open: boolean): Pick<FactRow, 'who' | 'says' | 'truth' | 'state' | 'none' | 'waiting'> {
  const proof = proofOf(state, m);
  const seller = sellerFirst({ state, m });
  // До симуляции — сумма по кривой. Ещё считаем — пустые строки той же высоты: «Not checked» сказать рано.
  const counting = m.valueLoading || (!m.counted && !state.clusters.error);
  const none = counting ? { who: BLANK, says: BLANK } : { who: NOT_CHECKED, says: `if ${seller}` };
  const formula = (sum: string) => ({ who: `If ${seller},`, says: `our formula says ${sum}` });
  const said = m.formulaUsd === null ? none : formula(usdSmall(m.formulaUsd));
  const { data } = proof ?? {};
  // Не запускали, и суммы нет: это не «не смогли проверить». Одна фраза на обе строки, место под ответ то же.
  if (!proof && !open && !counting && m.formulaUsd === null) return { who: 'Not run yet,', says: 'open to run it', none: BLANK };
  if (!data?.ok || data.curveUsd === null) return { ...said, waiting: !!proof && !data && !proof.error, none: proof ? undefined : open ? BLANK : 'open to run it' };
  // Формула наша, но здесь проверяют её саму: черта и значит «посчитали неверно».
  // Жест — по размеру расхождения: сеть дала больше формулы — формула ошиблась так же.
  const agreed = data.leftUsd === null ? null : data.curveUsd - Math.abs(data.curveUsd - data.leftUsd);
  return {
    ...formula(cents(data.curveUsd)),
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

  // Ждём — пусто, ответили без числа — «Not checked».
  const none = running ? BLANK : NOT_CHECKED;
  const sum = (n?: number | null) => (n == null ? none : cents(n));
  const gap = done && done.curveUsd !== null && done.leftUsd !== null ? Math.abs(done.curveUsd - done.leftUsd) : null;
  return (
    <section className="detail" aria-label="Live simulation" aria-busy={running}>
      <p>For {usd(state.amountUsd)}, if {sellerFirst({ state, m })}</p>
      <div className="strip-go">
        <Button disabled={!m.queueReady || running} onClick={onCheck}>Check against live network state</Button>
        <span role="status">{status}</span>
      </div>
      {/* До запуска показывать нечего. Список стоит под кнопкой: появится — кнопка останется на месте. */}
      {proof && (
        <ul className="sums">
          <li>Our formula, same pool <b>{sum(done?.curveUsd)}</b></li>
          <li>The network {done?.leftUsd == null ? <b>{none}</b> : <Pen size="value">{cents(done.leftUsd)}</Pen>}</li>
          <li>Difference <b>{sum(gap)}</b></li>
          <li>Checkpoint <span>{done ? done.checkpoint.toLocaleString('en-US') : none}</span></li>
          <li>Pool <span>{done ? <Explorer kind="object" id={done.pool}>{shortAddress(done.pool)}</Explorer> : none}</span></li>
        </ul>
      )}
    </section>
  );
}
