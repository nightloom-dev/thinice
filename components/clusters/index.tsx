// Группы связанных адресов списком (SPEC §5.3). Работает без графа.
import type { Cluster, ClusterReport, Stamp } from '../../src/contracts';
import { Card, CheckNotice, Notice, Skeleton, StampLabel, usd, usdSmall } from '../ui';

export const LINK_WORDS: Record<Cluster['links'][number]['type'], string> = {
  funding: 'shared funding source',
  transfer: 'direct token transfer',
  checkpoint: 'bought in the same checkpoint',
  size: 'similar buy size',
};

// Три значащие цифры: ранние группы держат и 0.002% выпуска, это не ноль.
const pct = (n: number) => `${n.toLocaleString('en-US', { maximumSignificantDigits: 3 })}%`;

function value(n: number | null) {
  return n === null ? 'unknown' : usdSmall(n);
}

/** Сколько вернётся пользователю, если продавец выйдет первым; usd = null — посчитать нельзя. */
export interface IfFirst { usd: number | null; stamp?: Stamp }
export interface Sellers { amountUsd: number; groups: Record<string, IfFirst>; holder?: IfFirst }

function FirstOut({ who, first, amountUsd, loading }: { who: string; first: IfFirst; amountUsd: number; loading: boolean }) {
  let answer = `: unknown`;
  if (loading) answer = ': loading…';
  else if (first.usd !== null) answer = `, ${usd(first.usd)} of your ${usd(amountUsd)} comes back`;
  return (
    <p>
      If {who} first{answer}{' '}
      {!loading && first.usd !== null && first.stamp && <StampLabel stamp={first.stamp} />}
    </p>
  );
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

type GroupProps = {
  cluster: Cluster; title: string; decimals: number | null; valueLoading: boolean; valueStamp?: Stamp; sellers?: Sellers;
};

function Group({ cluster, title, decimals, valueLoading, valueStamp, sellers }: GroupProps) {
  const first = sellers?.groups[cluster.id];
  const links = [...new Set(cluster.links.map((link) => LINK_WORDS[link.type]))];
  return (
    <li>
      <h3>{title}</h3>
      <p>Share of supply: {pct(cluster.supplyPct)}</p>
      {first && <FirstOut who="they sell" first={first} amountUsd={sellers!.amountUsd} loading={valueLoading} />}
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
  sellers?: Sellers;                    // суммы «если выйдет первым»
}

export function ClusterList({ report, error, decimals, valueLoading = false, valueStamp, sellers }: Props) {
  const title = 'Linked wallets';
  if (error !== undefined) return <Card title={title}><Notice kind="error" reason={error} /></Card>;
  if (!report) return <Card title={title}><Skeleton label="linked wallets" /></Card>;

  const { check, clusters, largestHolder, analysedWallets, stamp } = report;
  const unknown = check.status === 'unknown';
  let linked = 0;
  // Номера даём до отсева пустых: они должны совпадать с подписями графа.
  const titled = clusters.map((cluster) => ({ cluster, name: cluster.kind === 'creator' ? 'Creator group' : `Linked group ${++linked}` }));
  const holding = titled.filter(({ cluster }) => BigInt(cluster.tokens) > 0n);
  const empty = titled.length - holding.length;
  return (
    <Card title={title} stamp={stamp}>
      <CheckNotice check={check} />
      {holding.length > 0 && (
        <ul className="who">
          {holding.map(({ cluster, name }) => (
            <Group key={cluster.id} cluster={cluster} decimals={decimals} valueLoading={valueLoading} valueStamp={valueStamp} sellers={sellers}
              title={name} />
          ))}
        </ul>
      )}
      {empty > 0 && (
        <p>{`${empty}${holding.length > 0 ? ' more' : ''} ${empty === 1 ? 'group holds' : 'groups hold'} nothing now`}</p>
      )}
      {clusters.length === 0 && !unknown && <p>No linked wallet groups found.</p>}
      {largestHolder && (
        <p>
          {largestHolder.scannedAt ? 'Largest holder' : 'Largest among analysed wallets'}: <Address address={largestHolder.address} /> holds{' '}
          {pct(largestHolder.supplyPct)} of supply.{' '}
          {largestHolder.scannedAt && <StampLabel stamp={{ source: 'Full holder scan', at: largestHolder.scannedAt }} />}
        </p>
      )}
      {largestHolder && sellers?.holder && (
        <FirstOut who="this holder sells" first={sellers.holder} amountUsd={sellers.amountUsd} loading={valueLoading} />
      )}
      {!unknown && <p className="stamp">Wallets analysed: {analysedWallets}</p>}
    </Card>
  );
}
