import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { MapView } from '../../components/map';
import type { ScreenState } from '../../components/token-screen/model';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { Cluster, ClusterReport } from '../../src/contracts';
import { SOURCE_LABEL, text } from './text';

// The link graph is a map of circles: a group is a set of outlined circles, and what links them is in words next to
// it. The sample follows the contract: three groups of 10 wallets.
const group = (name: string, kind: Cluster['kind'], type: Cluster['links'][number]['type']): Cluster => {
  const wallets = Array.from({ length: 10 }, (_, i) => `0x${name}${i}`.padEnd(66, name));
  return {
    id: name, kind, wallets, links: wallets.slice(1).map((to) => ({ from: wallets[0]!, to, type })),
    tokens: '1000', supplyPct: 3, netChange24h: '0', valueUsd: null,
  };
};
const CLUSTERS = [group('a', 'linked', 'funding'), group('b', 'linked', 'size'), group('c', 'creator', 'transfer')];
const REPORT: ClusterReport = {
  check: { id: 'clusters', status: 'warn', title: 'Linked wallets', detail: '6% of the supply is held by linked wallets. Checked 30 early buyers.', source: 'Sui GraphQL' },
  clusters: CLUSTERS, largestHolder: null, analysedWallets: 30,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};

const render = (clusters: ScreenState['clusters'] = { data: REPORT }) => {
  const state: ScreenState = { token: { data: token() }, curve: { data: curve }, wider: { data: curve }, clusters, amountUsd: 1_000 };
  return html(<MapView coinType={LOFI} state={state} sold={new Set()} onSold={() => {}} onRetry={() => {}} />);
};
/** Circles of the map: centre and radius. */
const circles = (markup: string) => [...markup.matchAll(/<circle[^>]* cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)].map((m) => m.slice(1).map(Number));

describe('cluster graph', () => {
  test('the layout of 30 circles is finite, without NaN and repeatable', () => {
    const drawn = circles(render());
    expect(drawn).toHaveLength(30);
    expect(drawn.flat().every(Number.isFinite)).toBe(true);
    expect(circles(render())).toEqual(drawn);
    expect(render()).not.toMatch(/NaN|Infinity/);
  });

  test('every kind of link is named once; a foreign address in a link does not crash it; at most 60 circles', () => {
    const big = group('a', 'linked', 'size');
    big.wallets = Array.from({ length: 120 }, (_, i) => `0x${String(i).padStart(64, 'a')}`);
    big.links.push({ from: big.wallets[1]!, to: big.wallets[0]!, type: 'funding' }, { from: big.wallets[0]!, to: '0xnone', type: 'transfer' });
    const markup = render({ data: { ...REPORT, clusters: [big] } });
    expect(circles(markup)).toHaveLength(60);
    expect(text(markup)).toContain('What links 120 wallets Bought almost equal amounts Funded from the same source They sent this coin to each other Addresses (120)');
    expect(text(markup)).toContain('60 more linked wallets are not drawn.');
  });

  test('text alternative: the figure caption and the groups in words; no source or time', () => {
    const markup = render();
    const shown = text(markup);
    expect(markup).toContain('role="toolbar" aria-label="10 linked wallets circled as one group, 3% of supply"');
    expect(shown).toContain('What links 10 wallets Funded from the same source');
    expect(shown).toContain('What links 10 wallets Bought almost equal amounts');
    expect(shown).toContain('What links the creator’s 10 wallets They sent this coin to each other');
    expect(shown).toContain('How we link wallets Checked 30 early buyers.');
    expect(shown).not.toMatch(SOURCE_LABEL);
  });

  // prefers-reduced-motion: there is nothing to move, the positions are ready in the markup (a CSS rule turns off the
  // rest).
  test('without animation', () => {
    expect(render()).not.toMatch(/<animate|animation|transition/);
  });

  test('loading, unknown with a reason, source error, empty', () => {
    expect(text(render({}))).toContain('Checking the wallets, looking for links between them');
    expect(text(render({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'GraphQL timed out' } }))).toMatch(/not checked .*GraphQL timed out/);
    const unknown = render({ data: { ...REPORT, check: { ...REPORT.check, status: 'unknown', detail: 'launchpad' }, clusters: [] } });
    expect(text(unknown)).toMatch(/not checked .*launchpad/);
    expect(circles(unknown)).toHaveLength(0);
    expect(text(render({ data: { ...REPORT, clusters: [] } }))).toContain('30 wallets checked, no links found');
  });
});
