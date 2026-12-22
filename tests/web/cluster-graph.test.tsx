import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { ClusterGraph, layout } from '../../components/cluster-graph';
import type { Cluster, ClusterReport } from '../../src/contracts';
import { text } from './text';

// Образец по контракту: три группы по 10 кошельков.
const group = (name: string, kind: Cluster['kind'], type: Cluster['links'][number]['type']): Cluster => {
  const wallets = Array.from({ length: 10 }, (_, i) => `0x${name}${i}`);
  return {
    id: name, kind, wallets, links: wallets.slice(1).map((to) => ({ from: wallets[0]!, to, type })),
    tokens: '1000', supplyPct: 3, netChange24h: '0', valueUsd: null,
  };
};
const CLUSTERS = [group('a', 'linked', 'funding'), group('b', 'linked', 'size'), group('c', 'creator', 'transfer')];
const REPORT: ClusterReport = {
  check: { id: 'clusters', status: 'warn', title: 'Linked wallets', detail: 'One group holds 12% of supply', source: 'Sui GraphQL' },
  clusters: CLUSTERS, largestHolder: null, analysedWallets: 30,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};

describe('граф кластеров', () => {
  test('раскладка 30 узлов конечная, без NaN и повторяемая', () => {
    const { nodes, edges } = layout(CLUSTERS);
    expect(nodes).toHaveLength(30);
    expect(edges).toHaveLength(27);
    expect(nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
    expect(layout(CLUSTERS).nodes).toEqual(nodes);
    expect(html(<ClusterGraph report={REPORT} />)).not.toMatch(/NaN|Infinity/);
  });

  test('одна линия на пару — сильная связь; чужой адрес в связи не роняет; не больше 100 узлов', () => {
    const big = group('a', 'linked', 'size');
    big.wallets = Array.from({ length: 120 }, (_, i) => `0xa${i}`);
    big.links.push({ from: '0xa1', to: '0xa0', type: 'funding' }, { from: '0xa0', to: '0xnone', type: 'transfer' });
    const { nodes, edges } = layout([big]);
    expect(nodes).toHaveLength(100);
    expect(edges).toHaveLength(9);
    expect(edges.filter((edge) => edge.type === 'funding')).toHaveLength(1);
    expect(text(html(<ClusterGraph report={{ ...REPORT, clusters: [big] }} />))).toContain('Showing 100 of 120 wallets.');
  });

  test('текстовая замена: подпись SVG и группы словами, источник и время', () => {
    const markup = html(<ClusterGraph report={REPORT} />);
    const shown = text(markup);
    expect(markup).toContain('role="img" aria-label="Graph of 30 wallets and 27 links.');
    expect(shown).toContain('Linked group 1: 10 wallets, connected by shared funding source');
    expect(shown).toContain('Linked group 2: 10 wallets, connected by similar buy size');
    expect(shown).toContain('Creator group: 10 wallets, connected by direct token transfer');
    expect(shown).toContain('Warning One group holds 12% of supply');
    expect(shown).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
  });

  // prefers-reduced-motion: двигаться нечему — позиции готовы в разметке (CSS-правило гасит остальное).
  test('без анимации', () => {
    expect(html(<ClusterGraph report={REPORT} />)).not.toMatch(/<animate|animation|transition/);
  });

  test('загрузка, unknown с причиной, ошибка источника, пусто', () => {
    expect(text(html(<ClusterGraph />))).toContain('Loading wallet graph…');
    expect(text(html(<ClusterGraph error="GraphQL timed out" />))).toContain('Source error GraphQL timed out');
    const unknown = html(<ClusterGraph report={{ ...REPORT, check: { ...REPORT.check, status: 'unknown', detail: 'launchpad' }, clusters: [] }} />);
    expect(text(unknown)).toContain('Unknown launchpad');
    expect(unknown).not.toContain('class="graph"');
    expect(text(html(<ClusterGraph report={{ ...REPORT, clusters: [] }} />))).toContain('No linked wallet groups to draw.');
  });
});
