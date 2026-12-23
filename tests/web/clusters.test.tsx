import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Holders } from '../../components/facts/holders.tsx';
import { shortAddress, usd } from '../../components/ink/pen.ts';
import { model, type ScreenState } from '../../components/token-screen/model';
import { sell } from '../../lib/curve.ts';
import { curve, LOFI, token } from '../../e2e/mocks';
import type { Cluster, ClusterReport } from '../../src/contracts';
import { SOURCE_LABEL, text } from './text';

const wallet = (n: number) => `0x${String(n).repeat(64)}`;
const LINKED: Cluster = {
  id: 'a', kind: 'linked', wallets: [wallet(1), wallet(2), wallet(3)],
  links: [
    { from: wallet(1), to: wallet(2), type: 'funding' },
    { from: wallet(2), to: wallet(3), type: 'funding' },
    { from: wallet(1), to: wallet(3), type: 'transfer' },
  ],
  tokens: '4000000000000000', supplyPct: 12.3456, netChange24h: '-1500000000000', valueUsd: null,
};
const CREATOR: Cluster = {
  id: 'c', kind: 'creator', wallets: [wallet(7)], links: [],
  tokens: '20000', supplyPct: 0.002, netChange24h: '0', valueUsd: null,
};
const REPORT: ClusterReport = {
  check: { id: 'clusters', status: 'warn', title: 'Linked wallets', detail: 'One group holds 12% of supply', source: 'Sui GraphQL' },
  clusters: [LINKED, CREATOR],
  largestHolder: { address: wallet(9), tokens: '2000000000000000', supplyPct: 7.5 },
  analysedWallets: 60,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};
const render = (report?: ClusterReport, part: Partial<ScreenState> = {}) => {
  const state: ScreenState = { token: { data: token() }, curve: { data: curve }, wider: { data: curve }, clusters: { data: report }, amountUsd: 1_000, ...part };
  return html(<Holders coinType={LOFI} state={state} m={model(state)} shown={[]} onToggle={() => {}} />);
};
const BIG = shortAddress(wallet(9));

describe('list of clusters', () => {
  test('groups: figures, links in words, hrefs, largest holder; no source or time', () => {
    const markup = render(REPORT);
    const shown = text(markup);
    expect(shown).toContain(`3 linked wallets 12.35% of supply Hold 1.5K fewer tokens than a day ago (under 0.01% of supply) Worth ${usd(sell(curve, 4_000_000)!)} if sold at once`);
    expect(shown).toContain('3 linked wallets: what links them Funded from the same source They sent this coin to each other Addresses (3)');
    expect(shown).toContain(`Largest among analysed wallets: ${BIG} holds 7.5% of supply.`);
    expect(shown).not.toMatch(SOURCE_LABEL);
    expect(shown).toContain('One group holds 12% of supply');
    expect(markup).toContain('href="https://suiscan.xyz/mainnet/account/' + wallet(1) + '"');
    expect(shown).not.toMatch(/insider|scam/i);
  });

  test("holder from a full scan: 'Largest holder', no scan time", () => {
    const largestHolder = { ...REPORT.largestHolder!, scannedAt: '2026-12-21T09:15:40Z' };
    const shown = text(render({ ...REPORT, largestHolder }));
    expect(shown).toContain(`Largest holder: ${BIG} holds 7.5% of supply. Open the map`);
    expect(shown).not.toContain('among analysed');
  });

  test('the creator group is named separately, even when it comes first in the response', () => {
    const beyond = { ...CREATOR, tokens: '900000000000000000' }; // beyond the curve grid
    const shown = text(render({ ...REPORT, clusters: [beyond, LINKED] }));
    expect(shown).toContain('The creator under 0.01% of supply Holds as many as a day ago Worth under $134,431 if sold at once');
    expect(shown).toContain('3 linked wallets 12.35% of supply');
  });

  test('empty groups are collapsed into one row, a creator with coins stays', () => {
    const none = (id: string): Cluster => ({ ...LINKED, id, tokens: '0', supplyPct: 0, valueUsd: 0 });
    const shown = text(render({ ...REPORT, clusters: [LINKED, none('b'), none('d'), CREATOR] }));
    expect(shown).toContain('2 more groups hold nothing now.');
    expect(shown.match(/3 linked wallets \d/g)).toHaveLength(1);
    expect(shown).toContain('The creator');
    const allEmpty = text(render({ ...REPORT, clusters: [none('b')] }));
    expect(allEmpty).toContain('1 group holds nothing now.');
    expect(allEmpty).not.toContain('No linked');
  });

  test("the holder is named before the amount 'if they sell first'", () => {
    const shown = text(render(REPORT));
    expect(shown).toMatch(/What comes back if they sell first .*Largest among analysed 7\.5% of supply \$\d+ Put on the chart Out of your \$1,000, if only this one sells first\./);
  });

  test('only some still have coins: how many wallets still hold; if all hold or the members are unknown, there is no line', () => {
    const shown = (...tokens: string[]) => text(render({ ...REPORT, clusters: [{ ...LINKED, members: tokens.map((own, i) => ({ address: wallet(i + 1), tokens: own, boughtAt: null })) }] }));
    expect(shown('3000000000000000', '0', '1000000000000000')).toContain('3 linked wallets 12.35% of supply 2 of 3 still hold coins Hold 1.5K fewer');
    expect(shown('0', '4000000000000000', '0')).toContain('of supply 1 of 3 still holds coins Hold 1.5K fewer');
    for (const none of [shown('2000000000000000', '1000000000000000', '1000000000000000'), text(render(REPORT))]) {
      expect(none).toContain('3 linked wallets 12.35% of supply Hold 1.5K fewer');
      expect(none).not.toContain('still hold');
    }
  });

  test('the daily change comes with the share of supply, as on the map; without decimals and supply no amount is made up', () => {
    const t = token();
    const shown = (netChange24h: string, rights: object = {}) => text(render({ ...REPORT, clusters: [{ ...LINKED, netChange24h }] },
      { token: { data: { ...t, rights: { ...t.rights, token: { ...t.rights.token, ...rights } } } } }));
    expect(shown('-300000000000000')).toContain('of supply Hold 300K fewer tokens than a day ago (0.03% of supply) Worth');
    expect(shown('20000000000000000')).toContain('of supply Hold 20M more tokens than a day ago (2% of supply) Worth');
    expect(shown('-300000000000000', { supply: null })).toContain('of supply Hold 300K fewer tokens than a day ago Worth');
    expect(shown('-300000000000000', { decimals: null })).toContain('Hold fewer than a day ago (0.03% of supply)');
    expect(shown('-300000000000000', { decimals: null, supply: null })).toContain('Hold fewer than a day ago, amount unknown');
  });

  test('empty list', () => {
    const shown = text(render({ ...REPORT, check: { ...REPORT.check, status: 'ok' }, clusters: [], largestHolder: null }));
    expect(shown).toContain('No linked wallet groups found');
    expect(shown).not.toContain('60');   // the count is in the closed row, which stays visible above the open one
    expect(shown).not.toContain('Largest');
  });

  test("launchpad: unknown with a reason, not 'no groups'", () => {
    const detail = 'Token started on a launchpad: early history is not read yet';
    const shown = text(render({ ...REPORT, check: { ...REPORT.check, status: 'unknown', detail }, clusters: [], largestHolder: null, analysedWallets: 0 }));
    expect(shown).toContain(`Not checked. ${detail}`);
    expect(shown).not.toContain('No linked');
    expect(shown).not.toContain('wallets checked');
  });

  test('loading and source error', () => {
    expect(text(render())).toContain('Checking linked wallets…');
    const failed = { clusters: { error: { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'GraphQL timed out' } } };
    expect(text(render(undefined, failed))).toContain('Not checked. GraphQL timed out');
  });
});
