import { useState } from 'react';
import { CRACKING_CLUSTER_SUPPLY_PCT } from '../../lib/thresholds.ts';
import type { Cluster } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { backText, inPen, sharePct, shortAddress, usdSmall } from '../ink/pen.ts';
import { soldOf } from '../safe.ts';
import { toTokens } from '../token-screen/model.ts';
import { events } from '../token-screen/scenario.ts';
import { mapHref } from '../ui';
import { LINK_NOTE, LINK_WORDS, sinceYesterday } from './links.ts';
import { type Answer, BLANK, capital, Explorer, type FactProps, GESTURE, NOT_CHECKED, sentence, useHeld } from './parts.tsx';

/** A share from an incomplete check would read as an answer. */
export const reasons = (detail: string) => detail.split('. ')
  .map((phrase) => phrase.split(', ').filter((part) => !part.includes('%')).join(', ')).filter(Boolean);
const whyNot = (detail: string) => <>{NOT_CHECKED}. <small>{reasons(detail)[0]}</small></>;
/** With links found, "Not checked" would contradict them. */
export const unfinished = (detail: string, clusters: Cluster[]) => (clusters.some(({ kind }) => kind === 'linked')
  ? ['The check is not complete', ...reasons(detail.replace('The check is not complete: ', ''))] : [NOT_CHECKED, ...reasons(detail)]);

export function holdersAnswer({ counted, rows }: FactProps['m'], error?: string): Answer & { says?: string } {
  if (!counted) return error === undefined ? {} : { none: whyNot(error) };
  // A group that sold everything can't sell before you, but it gets no tick either.
  const holding = counted.clusters.filter((c) => BigInt(c.tokens) > 0n);
  const linked = holding.filter((c) => c.kind === 'linked');
  const count = (groups: Cluster[]) => groups.reduce((sum, c) => sum + c.wallets.length, 0);
  const wallets = count(linked);
  if (counted.check.status === 'unknown') {
    const { detail } = counted.check;
    const found = count(counted.clusters.filter((c) => c.kind === 'linked'));
    if (!found) return { none: whyNot(detail) };
    return { truth: wallets ? `at least ${wallets} linked wallets` : `the ${found} found have sold`, state: 'cracks', says: sentence(unfinished(detail, counted.clusters).slice(0, 2).join('. ')) };
  }
  const sold = !linked.length && counted.clusters.some((c) => c.kind === 'linked');
  const creator = holding.find((c) => c.kind === 'creator');
  const linkedPct = linked.reduce((sum, c) => sum + c.supplyPct, 0);
  // A linked group that still holds coins is still the reason there is no tick.
  if (creator && (!linked.length || creator.supplyPct > linkedPct)) {
    const alone = sold || creator.supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT ? 'cracks' : 'holds';
    return { truth: `creator holds ${sharePct(creator.supplyPct)}`, state: linked.length ? GESTURE[rows.holders.tone] : alone };
  }
  // "No links found" would be false.
  if (sold) return { truth: 'linked wallets hold nothing now', state: 'cracks' };
  const state = GESTURE[rows.holders.tone];
  if (!linked.length) return { truth: 'no links found', state };
  return { truth: `${wallets} linked wallets, ${sharePct(linkedPct)}`, state };
}

interface Props extends FactProps {
  coinType: string;
  shown: readonly string[];
  onToggle: (id: string) => void;
}

/** Only /api/token says whether the coin can be sold, so whether the row has amounts at all. */
export function HeldHolders(props: Props) {
  const { m, state } = props;
  const [again, setAgain] = useState(false);
  const { data = m, held } = useHeld({ data: m.report && (m.tokenSettled || !again) ? m : undefined, error: state.clusters.error });
  if (held && !again) setAgain(true);
  return <Holders {...props} m={data} held={held} />;
}

export function Holders({ coinType, state: { clusters, amountUsd }, m, shown, onToggle, held }: Props & { held?: false | string }) {
  const { report } = m;
  const status = <p role="status">{clusters.error ? `${NOT_CHECKED}. ${clusters.error.message}` : 'Checking linked wallets…'}</p>;
  if (!report) return <div className="detail">{status}</div>;
  const { check, largestHolder } = report;
  const sellers = events({ report }).map(({ id, pen }) => ({ id, name: capital(pen), group: report.clusters.find((c) => c.id === id) }));
  const checked = check.status !== 'unknown';
  const empty = report.clusters.filter((c) => BigInt(c.tokens) === 0n).length;

  const comesBack = (id: string) => {
    const { usd: back, atMost } = (id === 'holder' ? m.sellers?.holder : m.sellers?.groups[id]) ?? { usd: null };
    const on = shown.includes(id);
    return (
      <>
        {!m.valueLoading && back === null ? <span>{NOT_CHECKED}</span> : <Pen size="value">{m.valueLoading ? BLANK : inPen(backText(back!, atMost))}</Pen>}
        <Button size="sm" disabled={!!held || m.valueLoading || back === null} onClick={() => onToggle(id)}>{on ? 'Take off the chart' : 'Put on the chart'}</Button>
      </>
    );
  };
  const worth = ({ tokens }: Cluster) => {
    const { usd: sold, atMost } = m.curves && m.decimals !== null ? soldOf(m.curves, toTokens(tokens, m.decimals), m.tvlUsd) : { usd: null };
    return sold === null && !m.valueLoading ? `Worth: ${NOT_CHECKED.toLowerCase()}` : `Worth ${m.valueLoading ? '…' : backText(sold!, atMost)} if sold at once`;
  };

  const stillHold = ({ members = [] }: Cluster) => {
    const holding = members.filter(({ tokens }) => BigInt(tokens) > 0n).length;
    return holding < members.length && <span>{holding} of {members.length} still {holding === 1 ? 'holds' : 'hold'} coins</span>;
  };

  return (
    <div className="detail pools-at">
      {held && status}
      <div className={held || undefined}>
        {!checked && <p>{sentence(unfinished(check.detail, report.clusters).join('. '))}</p>}
        <div className="two">
          {sellers.length > 0 && (
            <div>
              <h3>{m.unsellable ? 'Who can sell before you' : 'What comes back if they sell first'}</h3>
              <ul className="who">
                {sellers.map(({ id, name, group }) => (
                  <li key={id}>
                    <div>
                      <b>{name}</b>
                      <span>{sharePct((group ?? largestHolder!).supplyPct)} of supply</span>
                      {group && stillHold(group)}
                      {group && <span>{group.wallets.length === 1 ? 'Holds' : 'Hold'} {sinceYesterday(group.netChange24h, m.decimals, m.info?.supply)}</span>}
                      {group && !m.unsellable && <span>{worth(group)}</span>}
                    </div>
                    {!m.unsellable && comesBack(id)}
                  </li>
                ))}
              </ul>
              {!m.unsellable && <p className="fine">Out of your {m.amountUsd === null ? 'coins' : usdSmall(m.amountUsd)}, if only this one sells first.</p>}
            </div>
          )}
          <div>
            {report.clusters.length === 0 && checked && <h3>No linked wallet groups found</h3>}
            {sellers.map(({ id, name, group }) => group && (
              <div key={id} className="why-group">
                <h3>{name}{group.kind === 'linked' && ': what links them'}</h3>
                <ul className="why is-first">
                  {[...new Set(group.links.map((link) => LINK_WORDS[link.type]))].map((words) => <li key={words}>{capital(words)}</li>)}
                </ul>
                <details>
                  <summary>Addresses ({group.wallets.length})</summary>
                  <ul>
                    {group.wallets.map((address) => <li key={address}><Explorer kind="account" id={address}>{shortAddress(address)}</Explorer></li>)}
                  </ul>
                </details>
              </div>
            ))}
            {sellers.some(({ group }) => group?.links.length) && <p className="fine">{LINK_NOTE}</p>}
            {empty > 0 && <p className="fine">{`${empty}${sellers.some((s) => s.group) ? ' more' : ''} ${empty === 1 ? 'group holds' : 'groups hold'} nothing now.`}</p>}
            {largestHolder && (
              <p>
                {largestHolder.scannedAt ? 'Largest holder' : 'Largest among analysed wallets'}:{' '}
                <Explorer kind="account" id={largestHolder.address}>{shortAddress(largestHolder.address)}</Explorer> holds {sharePct(largestHolder.supplyPct)} of supply.
              </p>
            )}
            <div className="strip-go">
              <Button href={mapHref(coinType, amountUsd)} prefetch={false} size="sm">Open the map</Button>
            </div>
          </div>
        </div>
        {checked && <p className="fine">{sentence(check.detail)}</p>}
      </div>
    </div>
  );
}
