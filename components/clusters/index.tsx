// Группы связанных адресов списком (SPEC §5.3). Работает без графа.
import type { Cluster, ClusterReport, Stamp } from '../../src/contracts';
import { Card, CheckNotice, Notice, Skeleton, StampLabel, usd } from '../ui';

export const LINK_WORDS: Record<Cluster['links'][number]['type'], string> = {
  funding: 'shared funding source',
  transfer: 'direct token transfer',
  checkpoint: 'bought in the same checkpoint',
  size: 'similar buy size',
};

// Три значащие цифры: ранние группы держат и 0.002% выпуска, это не ноль.
const pct = (n: number) => `${n.toLocaleString('en-US', { maximumSignificantDigits: 3 })}%`;

function value(n: number | null) {
  if (n === null) return 'unknown';
  if (n > 0 && n < 1) return 'under $1';
  return usd(n);
}

function change24h(raw: string, decimals: number | null) {
  const delta = BigInt(raw);
  if (delta === 0n) return 'no change';
  const word = delta < 0n ? 'down' : 'up';
  if (decimals === null) return `${word}, amount unknown`;
  const tokens = Number(delta < 0n ? -delta : delta) / 10 ** decimals;
  return `${word} ${tokens.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 })} tokens`;
}

function Address({ address }: { address: string }) {
  return (
    <a href={`https://suiscan.xyz/mainnet/account/${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">
      {address}
    </a>
  );
}

type GroupProps = { cluster: Cluster; title: string; decimals: number | null; valueLoading: boolean; valueStamp?: Stamp };

function Group({ cluster, title, decimals, valueLoading, valueStamp }: GroupProps) {
  const links = [...new Set(cluster.links.map((link) => LINK_WORDS[link.type]))];
  return (
    <li>
      <h3>{title}</h3>
      <p>Share of supply: {pct(cluster.supplyPct)}</p>
      <p>Value: {valueLoading ? 'loading…' : value(cluster.valueUsd)}</p>
      {valueStamp && !valueLoading && cluster.valueUsd !== null && <StampLabel stamp={valueStamp} />}
      <p>Change in 24 h: {change24h(cluster.netChange24h, decimals)}</p>
      {links.length > 0 && <p>Connected by: {links.join(', ')}</p>}
      <details>
        <summary>Addresses ({cluster.wallets.length})</summary>
        <ul>
          {cluster.wallets.map((address) => (
            <li key={address}>
              <Address address={address} />
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

interface Props {
  report?: ClusterReport;               // нет ни отчёта, ни ошибки — загрузка
  error?: string;                       // источник не ответил
  decimals: number | null;              // из TokenInfo; null — права не прочитаны
  valueLoading?: boolean;               // стоимость групп ещё считается
  valueStamp?: Stamp;                   // источник и время стоимости — кривой (ADR-0015)
}

export function ClusterList({ report, error, decimals, valueLoading = false, valueStamp }: Props) {
  const title = 'Linked wallets';
  if (error !== undefined) return <Card title={title}><Notice kind="error" reason={error} /></Card>;
  if (!report) return <Card title={title}><Skeleton label="linked wallets" /></Card>;

  const { check, clusters, largestHolder, analysedWallets, stamp } = report;
  const unknown = check.status === 'unknown';
  let linked = 0;
  return (
    <Card title={title} stamp={stamp}>
      <CheckNotice check={check} />
      {clusters.length > 0 ? (
        <ul>
          {clusters.map((cluster) => (
            <Group key={cluster.id} cluster={cluster} decimals={decimals} valueLoading={valueLoading} valueStamp={valueStamp}
              title={cluster.kind === 'creator' ? 'Creator group' : `Linked group ${++linked}`} />
          ))}
        </ul>
      ) : (
        !unknown && <p>No linked wallet groups found.</p>
      )}
      {largestHolder && (
        <p>
          {largestHolder.scannedAt ? 'Largest holder' : 'Largest among analysed wallets'}: <Address address={largestHolder.address} /> holds{' '}
          {pct(largestHolder.supplyPct)} of supply.{' '}
          {largestHolder.scannedAt && <StampLabel stamp={{ source: 'Full holder scan', at: largestHolder.scannedAt }} />}
        </p>
      )}
      {!unknown && <p className="stamp">Wallets analysed: {analysedWallets}</p>}
    </Card>
  );
}
