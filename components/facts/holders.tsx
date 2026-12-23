// Строка Holders: кто может продать раньше, сколько тогда вернётся и почему кошельки считаем связанными (SPEC §5.3).
import { CRACKING_CLUSTER_SUPPLY_PCT } from '../../lib/thresholds.ts';
import type { Cluster } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { Pen } from '../ink/marks.tsx';
import { inPen, sharePct, shortAddress, usd, usdSmall } from '../ink/pen.ts';
import { events } from '../token-screen/scenario.ts';
import { StampLabel } from '../ui';
import { change24h, LINK_WORDS } from './links.ts';
import { type Answer, BLANK, capital, Explorer, type FactProps, GESTURE, NOT_CHECKED, Source } from './parts.tsx';

/** «One owner» — только если каждый кошелёк связан деньгами. Одного чекпоинта и размера покупки мало. */
const oneOwner = ({ wallets, links }: Cluster) => wallets.every((wallet) =>
  links.some(({ type, from, to }) => (type === 'funding' || type === 'transfer') && (from === wallet || to === wallet)));

export function holdersAnswer({ counted, rows }: FactProps['m']): Answer {
  if (!counted || counted.check.status === 'unknown') return {};
  const linked = counted.clusters.filter((c) => c.kind === 'linked');
  const creator = counted.clusters.find((c) => c.kind === 'creator' && BigInt(c.tokens) > 0n);
  if (!linked.length && creator) {
    return { truth: `creator holds ${sharePct(creator.supplyPct)}`, state: creator.supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT ? 'cracks' : 'holds' };
  }
  const state = GESTURE[rows.holders.tone];
  if (!linked.length) return { truth: 'no links found', state };
  const share = sharePct(linked.reduce((sum, c) => sum + c.supplyPct, 0));
  const wallets = linked.reduce((sum, c) => sum + c.wallets.length, 0);
  return { truth: linked.length === 1 && oneOwner(linked[0]!) ? `one owner, ${share}` : `${wallets} linked wallets, ${share}`, state };
}

interface Props extends FactProps {
  coinType: string;
  shown: readonly string[];            // продавцы, которые уже на графике
  onToggle: (id: string) => void;      // id — как у events()
}

export function Holders({ coinType, state: { clusters }, m, shown, onToggle }: Props) {
  const { report } = m;
  if (!report) {
    return <div className="detail"><p role="status">{clusters.error ? `${NOT_CHECKED}. ${clusters.error.message}` : 'Checking linked wallets…'}</p></div>;
  }
  const { check, largestHolder } = report;
  // Те же продавцы, id и имена, что на графике. Группы, которые уже всё продали, сюда не попадают.
  const sellers = events({ report }).map(({ id, pen }) => ({ id, name: capital(pen), group: report.clusters.find((c) => c.id === id) }));
  const empty = report.clusters.filter((c) => BigInt(c.tokens) === 0n).length;

  const comesBack = (id: string) => {
    const back = (id === 'holder' ? m.sellers?.holder : m.sellers?.groups[id])?.usd ?? null;
    const on = shown.includes(id);
    return (
      <>
        {!m.valueLoading && back === null ? <span>{NOT_CHECKED}</span> : <Pen size="value">{m.valueLoading ? BLANK : inPen(back!)}</Pen>}
        <Button size="sm" disabled={m.valueLoading || back === null} onClick={() => onToggle(id)}>{on ? 'Take off the chart' : 'Put on the chart'}</Button>
      </>
    );
  };
  let worth = (group: Cluster) => (group.valueUsd === null ? NOT_CHECKED.toLowerCase() : usdSmall(group.valueUsd));
  if (m.valueLoading) worth = () => '…';

  return (
    <div className="detail">
      <p>{check.status === 'unknown' && `${NOT_CHECKED}. `}{check.detail}</p>
      <div className="two">
        <div>
          {/* Продать нельзя — сумм выхода нет нигде на экране. */}
          <h3>{m.unsellable ? 'Who can sell before you' : 'What comes back if they sell first'}</h3>
          <ul className="who">
            {sellers.map(({ id, name, group }) => (
              <li key={id}>
                <div>
                  <b>{name}</b>
                  <span>{sharePct((group ?? largestHolder!).supplyPct)} of supply</span>
                  {group && <span>In 24 h: {change24h(group.netChange24h, m.decimals)}</span>}
                  {group && !m.unsellable && <span>Worth: {worth(group)}</span>}
                </div>
                {!m.unsellable && comesBack(id)}
              </li>
            ))}
          </ul>
          {sellers.length > 0 && !m.unsellable && <p className="fine">Out of your {usd(m.amountUsd)}, if only this one sells first.</p>}
          {empty > 0 && <p className="fine">{`${empty}${sellers.some((s) => s.group) ? ' more' : ''} ${empty === 1 ? 'group holds' : 'groups hold'} nothing now`}</p>}
          {!m.unsellable && <Source stamp={m.curves?.stamp} />}
        </div>
        <div>
          {report.clusters.length === 0 && check.status !== 'unknown' && <h3>No linked wallet groups found</h3>}
          {sellers.map(({ id, name, group }) => group && (
            <div key={id} className="why-group">
              <h3>{name}{group.kind === 'linked' && (oneOwner(group) ? ': why one owner' : ': what links them')}</h3>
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
          {largestHolder && (
            <p>
              {largestHolder.scannedAt ? 'Largest holder' : 'Largest among analysed wallets'}:{' '}
              <Explorer kind="account" id={largestHolder.address}>{shortAddress(largestHolder.address)}</Explorer> holds {sharePct(largestHolder.supplyPct)} of supply.{' '}
              {largestHolder.scannedAt && <StampLabel stamp={{ source: 'Full holder scan', at: largestHolder.scannedAt }} />}
            </p>
          )}
          <div className="strip-go">
            {check.status !== 'unknown' && <span>Wallets analysed: {report.analysedWallets}</span>}
            <Button href={`/t/${encodeURIComponent(coinType)}/map`} prefetch={false} size="sm">Open the map</Button>
          </div>
          <Source stamp={report.stamp} />
        </div>
      </div>
    </div>
  );
}
