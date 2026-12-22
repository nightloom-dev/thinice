// Граф связанных кошельков (SPEC §5.3): узлы — кошельки, рёбра — вид связи. Список — components/clusters.
import { memo } from 'react';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force';
import type { Cluster, ClusterReport } from '../../src/contracts';
import { LINK_WORDS } from '../clusters';
import { Card, CheckNotice, Notice, Skeleton } from '../ui';

// Размеры рисунка, не пороги вердикта.
const maxNodes = 100;                                 // contracts/clusters.md
const radius = 7;
const TYPES = Object.keys(LINK_WORDS) as Cluster['links'][number]['type'][]; // сначала сильные

interface Node extends SimulationNodeDatum { id: string; creator: boolean }

/** Раскладка целиком до отрисовки: без таймера и анимации, один вход — одна картинка. */
export function layout(clusters: Cluster[]) {
  const all = new Map<string, Node>();
  for (const cluster of clusters) {
    for (const id of cluster.wallets) if (!all.has(id)) all.set(id, { id, creator: cluster.kind === 'creator' });
  }
  const nodes = [...all.values()].slice(0, maxNodes);
  const shown = new Map(nodes.map((node) => [node.id, node]));

  // На пару кошельков одна линия — самой сильной связи.
  const pairs = new Map<string, { source: Node; target: Node; type: Cluster['links'][number]['type'] }>();
  const links = clusters.flatMap((cluster) => cluster.links).sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
  for (const { from, to, type } of links) {
    const source = shown.get(from);
    const target = shown.get(to);
    const key = [from, to].sort().join(' ');
    if (source && target && source !== target && !pairs.has(key)) pairs.set(key, { source, target, type });
  }
  const edges = [...pairs.values()];

  forceSimulation(nodes)
    .force('link', forceLink(edges.map(({ source, target }) => ({ source, target }))).distance(40))
    .force('charge', forceManyBody().strength(-80))
    .force('collide', forceCollide(radius * 1.5))
    .force('x', forceX())
    .force('y', forceY())
    .stop()
    .tick(300);

  return { nodes, edges, total: all.size };
}

function summary(cluster: Cluster) {
  const types = TYPES.filter((type) => cluster.links.some((link) => link.type === type));
  const by = types.length > 0 ? `, connected by ${types.map((type) => LINK_WORDS[type]).join(', ')}` : '';
  return `${cluster.wallets.length} wallets${by}`;
}

function Graph({ clusters }: { clusters: Cluster[] }) {
  const { nodes, edges, total } = layout(clusters);
  const xs = nodes.map((node) => node.x!);
  const ys = nodes.map((node) => node.y!);
  const pad = radius * 3;
  const left = Math.min(...xs) - pad;
  const top = Math.min(...ys) - pad;
  // Не уже 240: три кошелька не должны растянуться на весь экран.
  const width = Math.max(Math.max(...xs) + pad - left, 240);
  const height = Math.max(...ys) + pad - top;
  const x = left - (width - (Math.max(...xs) + pad - left)) / 2;
  let linked = 0;
  return (
    <>
      <svg className="graph" viewBox={`${x} ${top} ${width} ${height}`} role="img"
        aria-label={`Graph of ${nodes.length} wallets and ${edges.length} links. The groups are described in text below.`}>
        {edges.map(({ source, target, type }) => (
          <line key={`${source.id} ${target.id}`} className={`graph-link graph-${type}`} x1={source.x} y1={source.y} x2={target.x} y2={target.y}>
            <title>{LINK_WORDS[type]}</title>
          </line>
        ))}
        {nodes.map((node) =>
          node.creator ? (
            <rect key={node.id} className="graph-creator" x={node.x! - radius} y={node.y! - radius} width={radius * 2} height={radius * 2}>
              <title>{`Creator group: ${node.id}`}</title>
            </rect>
          ) : (
            <circle key={node.id} className="graph-wallet" cx={node.x} cy={node.y} r={radius}>
              <title>{node.id}</title>
            </circle>
          ),
        )}
      </svg>
      <p className="stamp">
        ● linked wallet · ■ creator group · solid line: shared funding source or direct token transfer · dashed line: same checkpoint or similar buy size
      </p>
      <ul>
        {clusters.map((cluster) => (
          <li key={cluster.id}>
            {cluster.kind === 'creator' ? 'Creator group' : `Linked group ${++linked}`}: {summary(cluster)}
          </li>
        ))}
      </ul>
      {total > nodes.length && <p className="stamp">Showing {nodes.length} of {total} wallets.</p>}
    </>
  );
}

interface Props {
  report?: ClusterReport;               // нет ни отчёта, ни ошибки — загрузка
  error?: string;                       // источник не ответил
}

// memo: раскладка на 100 узлах — около 120 мс, перерисовка родителя с тем же отчётом не должна её повторять.
export const ClusterGraph = memo(function ClusterGraph({ report, error }: Props) {
  const title = 'Wallet graph';
  if (error !== undefined) return <Card title={title}><Notice kind="error" reason={error} /></Card>;
  if (!report) return <Card title={title}><Skeleton label="wallet graph" /></Card>;

  const { check, clusters, stamp } = report;
  return (
    <Card title={title} stamp={stamp}>
      <CheckNotice check={check} />
      {clusters.some((cluster) => cluster.wallets.length > 0) ? (
        <Graph clusters={clusters} />
      ) : (
        check.status !== 'unknown' && <p>No linked wallet groups to draw.</p>
      )}
    </Card>
  );
});
