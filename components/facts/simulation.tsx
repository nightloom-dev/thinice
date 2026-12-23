import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { iceState, shortAddress, usd, usdSmall } from '../ink/pen.ts';
import type { FactRow } from '../ink/lists.tsx';
import { sameRequest, type ScreenState } from '../token-screen/model';
import { sellsFirst } from '../ui';
import { BLANK, Explorer, type FactProps, NOT_CHECKED } from './parts.tsx';

const cents = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const proofOf = ({ proof, amountUsd }: ScreenState, { x }: FactProps['m']) =>
  (proof && sameRequest(proof, amountUsd, x) ? proof : undefined);

/** The main amount on the screen may be about another outcome, so the seller is always named. */
function sellerFirst({ state, m: { x, partial } }: FactProps) {
  if (x.source === 'preset') return sellsFirst(x.supplyPct);
  if (x.source === 'holder') {
    const { largestHolder: holder, clusters } = state.clusters.data!;
    if (clusters.some((c) => c.kind === 'creator' && c.wallets.includes(holder!.address))) return sellsFirst('creatorWallet');
    return sellsFirst('holder', !holder!.scannedAt);
  }
  if (!state.clusters.data!.clusters.some((c) => c.kind === 'linked' && c.supplyPct)) return sellsFirst('you');
  return partial ? 'linked wallets we found sell first' : sellsFirst('linked');
}

export function simulationFact({ state, m }: FactProps, open: boolean): Pick<FactRow, 'who' | 'says' | 'truth' | 'state' | 'none' | 'waiting'> {
  const proof = proofOf(state, m);
  const seller = sellerFirst({ state, m });
  const counting = m.valueLoading || (!m.counted && !state.clusters.error);
  const none = counting ? { who: BLANK, says: BLANK } : { who: NOT_CHECKED, says: `if ${seller}` };
  const formula = (sum: string) => ({ who: `If ${seller},`, says: `our formula says ${sum}` });
  const said = m.formulaUsd === null ? none : formula(usdSmall(m.formulaUsd));
  const { data } = proof ?? {};
  // Not run is not "could not be checked".
  if (!proof && !open && !counting && m.formulaUsd === null) return { who: 'Not run yet,', says: 'open to run it', none: BLANK };
  if (!data?.ok || data.curveUsd === null) return { ...said, waiting: !!proof && !data && !proof.error, none: proof ? undefined : open ? BLANK : 'open to run it' };
  // If the network gives more than the formula, the formula is wrong just the same.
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
