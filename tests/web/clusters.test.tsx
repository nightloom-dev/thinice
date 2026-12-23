import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { ClusterList } from '../../components/clusters';
import type { Cluster, ClusterReport } from '../../src/contracts';
import { text } from './text';

const LINKED: Cluster = {
  id: 'a', kind: 'linked', wallets: ['0xa1', '0xa2', '0xa3'],
  links: [
    { from: '0xa1', to: '0xa2', type: 'funding' },
    { from: '0xa2', to: '0xa3', type: 'funding' },
    { from: '0xa1', to: '0xa3', type: 'transfer' },
  ],
  tokens: '5000000000000', supplyPct: 12.3456, netChange24h: '-1500000000000', valueUsd: 4321.6,
};
const CREATOR: Cluster = {
  id: 'c', kind: 'creator', wallets: ['0xc1'], links: [],
  tokens: '20000', supplyPct: 0.002, netChange24h: '0', valueUsd: null,
};
const REPORT: ClusterReport = {
  check: { id: 'clusters', status: 'warn', title: 'Linked wallets', detail: 'One group holds 12% of supply', source: 'Sui GraphQL' },
  clusters: [LINKED, CREATOR],
  largestHolder: { address: '0xbig', tokens: '9000000000000', supplyPct: 7.5 },
  analysedWallets: 60,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};
const render = (report: ClusterReport, decimals: number | null = 9) => html(<ClusterList report={report} decimals={decimals} />);

describe('список кластеров', () => {
  test('группы: цифры, связи словами, ссылки, крупнейший держатель, источник', () => {
    const markup = render(REPORT);
    const shown = text(markup);
    expect(shown).toContain('Linked group 1 Share of supply: 12.3% Value: $4,322 Change in 24 h: down 1.5K tokens');
    expect(shown).toContain('Connected by: shared funding source, direct token transfer Addresses (3)');
    expect(shown).toContain('Largest among analysed wallets: 0xbig holds 7.5% of supply.');
    expect(shown).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
    expect(shown).toContain('Warning One group holds 12% of supply');
    expect(markup).toContain('href="https://suiscan.xyz/mainnet/account/0xa1"');
    expect(shown).not.toMatch(/insider|scam/i);
  });

  test('держатель из полного обхода: «Largest holder» и время обхода', () => {
    const largestHolder = { ...REPORT.largestHolder!, scannedAt: '2026-12-21T09:15:40Z' };
    const shown = text(render({ ...REPORT, largestHolder }));
    expect(shown).toContain('Largest holder: 0xbig holds 7.5% of supply. Full holder scan · 2026-12-21 09:15 UTC');
    expect(shown).not.toContain('among analysed');
  });

  test('группа создателя названа отдельно и не сбивает нумерацию', () => {
    const shown = text(render({ ...REPORT, clusters: [CREATOR, LINKED] }));
    expect(shown).toContain('Creator group Share of supply: 0.002% Value: unknown Change in 24 h: no change Addresses (1)');
    expect(shown).toContain('Linked group 1');
  });

  test('пустые группы свёрнуты в одну строку, creator с монетами остаётся', () => {
    const none = (id: string): Cluster => ({ ...LINKED, id, tokens: '0', supplyPct: 0, valueUsd: 0 });
    const shown = text(render({ ...REPORT, clusters: [LINKED, none('b'), none('d'), CREATOR] }));
    expect(shown).toContain('2 more groups hold nothing now');
    expect(shown).toContain('Linked group 1');
    expect(shown).toContain('Creator group');
    expect(shown).not.toMatch(/Linked group [23]/);
    const allEmpty = text(render({ ...REPORT, clusters: [none('b')] }));
    expect(allEmpty).toContain('1 group holds nothing now');
    expect(allEmpty).not.toContain('No linked');
  });

  test('держатель назван раньше суммы «if this holder sells first»', () => {
    const sellers = { amountUsd: 1000, groups: {}, holder: { usd: 349 } };
    const shown = text(html(<ClusterList report={REPORT} decimals={9} sellers={sellers} />));
    expect(shown).toMatch(/Largest among analysed wallets: .*If this holder sells first, \$349 of your \$1,000 comes back/);
  });

  test('без decimals сумма изменения не выдумывается', () => {
    expect(text(render(REPORT, null))).toContain('down, amount unknown');
  });

  test('пустой список', () => {
    const shown = text(render({ ...REPORT, check: { ...REPORT.check, status: 'ok' }, clusters: [], largestHolder: null }));
    expect(shown).toContain('No linked wallet groups found.');
    expect(shown).toContain('Wallets analysed: 60');
    expect(shown).not.toContain('Largest');
  });

  test('лаунчпад: unknown с причиной, а не «групп нет»', () => {
    const detail = 'Token started on a launchpad: early history is not read yet';
    const shown = text(render({ ...REPORT, check: { ...REPORT.check, status: 'unknown', detail }, clusters: [], largestHolder: null, analysedWallets: 0 }));
    expect(shown).toContain(`Unknown ${detail}`);
    expect(shown).not.toContain('No linked');
    expect(shown).not.toContain('Wallets analysed');
  });

  test('загрузка и ошибка источника', () => {
    expect(text(html(<ClusterList decimals={9} />))).toContain('Loading linked wallets…');
    expect(text(html(<ClusterList decimals={9} error="GraphQL timed out" />))).toContain('Source error GraphQL timed out');
  });
});
