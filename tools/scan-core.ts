// Поиск демо-токена (SPEC §15, AC-19): монеты из топа пулов, кластеры и потеря за крупнейшим. Сеть — аргументами.
import { normalizeStructTag } from '@mysten/sui/utils';
import { findClusters } from '../lib/clusters.ts';
import { buildCurves, queueUsd } from '../lib/curve.ts';
import { readLiquidity } from '../lib/liquidity.ts';
import { readRights } from '../lib/rights.ts';
import { DEFAULT_AMOUNT_USD } from '../lib/thresholds.ts';
import type { ClusterReport } from '../src/contracts/clusters.ts';
import type { MarketData, Quoter } from '../src/contracts/market.ts';
import type { SuiReader } from '../src/contracts/sui.ts';

export const TOP_POOLS = 100;

/** Монеты, в которых котируют: их не проверяем. */
const QUOTE_COINS = new Set([
  '0x2::sui::SUI',
  '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
  '0x5d4b302506645c37ff133b98c4b50a5ae14841659738d6d733d59d0d217a93bf::coin::COIN', // wUSDC
  '0x375f70cf2ae4c00bf37117d0c85a2c71545e6ee05c4a5c7d282cd66a4504b068::usdt::USDT',
  '0xc060006111016b8a020ad5b33834984a437aaa7d3c74c18e09a95d48aceab08c::coin::COIN', // wUSDT
].map((type) => normalizeStructTag(type)));

export interface Token { coinType: string; symbol: string }

export interface TopPools {
  data: { relationships: Record<'base_token' | 'quote_token', { data: { id: string } }> }[];
  included?: { id: string; attributes: { address: string; symbol: string } }[];
}

/** unchecked — проверить нельзя и повтор не поможет; failed — отказал источник, следующий запуск повторит. */
export interface Row extends Token {
  status: 'checked' | 'launchpad' | 'unchecked' | 'failed';
  note: string;
  clustersPct: number | null;   // связанные кошельки, без группы создателя (A-25)
  creatorPct: number | null;    // создатель и получатели его монет (SPEC §5.3)
  largestPct: number | null;    // крупнейшая связанная группа — за ней считаем очередь
  lossPct: number | null;       // вход DEFAULT_AMOUNT_USD после продажи этой группы
  holderPct: number | null;
}

export interface State { tokens: Token[]; rows: Record<string, Row> }

/** Символ и тексты ошибок — чужой ввод: управляющие символы в терминал не выводим (INV-16). */
const plain = (text: string) => text.replace(/[\p{C}|]/gu, '').slice(0, 200);

/** Монеты из страниц топа по порядку объёма: первые TOP_POOLS пулов, без повторов и котировочных монет. */
export function topTokens(pages: TopPools[]): Token[] {
  const symbols = new Map(pages.flatMap((p) => p.included ?? []).map((t) => [t.id, t.attributes.symbol]));
  const tokens = new Map<string, Token>();
  for (const pool of pages.flatMap((p) => p.data).slice(0, TOP_POOLS)) {
    for (const side of ['base_token', 'quote_token'] as const) {
      const { id } = pool.relationships[side].data;
      const coinType = normalizeStructTag(id.slice(id.indexOf('_') + 1));
      if (!QUOTE_COINS.has(coinType)) tokens.set(coinType, { coinType, symbol: plain(symbols.get(id) ?? '') });
    }
  }
  return [...tokens.values()];
}

export interface Deps { sui: SuiReader; market: MarketData; quoter: Quoter }

/** Один запрос к GeckoTerminal (пулы) на монету. report — только когда кластеры действительно посчитаны. */
export async function scanToken(
  { sui, market, quoter }: Deps, token: Token,
): Promise<{ row: Row; report?: ClusterReport }> {
  const row = (status: Row['status'], note: string, rest: Partial<Row> = {}): Row => ({
    ...token, status, note: plain(note), clustersPct: null, creatorPct: null, largestPct: null, lossPct: null, holderPct: null, ...rest,
  });
  try {
    // Свечи скану не нужны: отказ делает unknown только «момент входа» и экономит запрос.
    const liquidity = await readLiquidity(
      { ...market, candles: () => Promise.reject(new Error('not needed')) }, token.coinType, sui,
    );
    if (!liquidity.pools.length) {
      const failed = liquidity.feeCheck.detail.endsWith('unavailable');
      return { row: row(failed ? 'failed' : 'unchecked', liquidity.feeCheck.detail) };
    }
    if (!liquidity.firstPool) return { row: row('unchecked', 'не известна дата одного из пулов') };

    const rights = await readRights(sui, token.coinType);
    const { supply, decimals } = rights?.token ?? {};
    if (!rights || !supply || supply === '0' || decimals == null) {
      return { row: row('unchecked', 'не известен выпуск монеты') };
    }
    // Без создателя его раздача попала бы в связанные кошельки и завысила долю.
    if (!rights.creator) return { row: row('failed', 'не известен создатель монеты') };

    const report = await findClusters(sui, {
      coinType: token.coinType, firstPool: liquidity.firstPool, supply: BigInt(supply), creator: rights.creator,
    });
    const { detail, status } = report.check;
    if (!report.analysedWallets) {
      if (detail.startsWith('Could not check')) return { row: row('failed', detail) };
      return { row: row(detail.startsWith('Launchpad') ? 'launchpad' : 'unchecked', detail) };
    }

    const linked = report.clusters.filter((c) => c.kind === 'linked');
    const share = (clusters: ClusterReport['clusters']) => clusters.reduce((sum, c) => sum + c.supplyPct, 0);
    const largest = linked[0];
    const found = {
      clustersPct: share(linked),
      creatorPct: share(report.clusters.filter((c) => c.kind === 'creator')),
      largestPct: largest?.supplyPct ?? 0,
      holderPct: report.largestHolder?.supplyPct ?? null,
    };
    const note = status === 'unknown' ? detail : '';
    if (!largest || largest.tokens === '0') return { row: row('checked', note, found), report };

    const x = Number(largest.tokens) / 10 ** decimals;
    const xMax = Math.max(x, Number(supply) / 100 / 10 ** decimals);
    try {
      const curves = await buildCurves(quoter, { type: token.coinType, decimals }, xMax);
      const left = curves && queueUsd(curves, DEFAULT_AMOUNT_USD, x);
      const lossPct = left == null ? null : (1 - left / DEFAULT_AMOUNT_USD) * 100;
      return { row: row('checked', curves ? note : 'нет рынка', { ...found, lossPct }), report };
    } catch (error) {
      return { row: row('failed', `кривая: ${String(error)}`, found), report };
    }
  } catch (error) {
    return { row: row('failed', String(error)) };
  }
}

/** Монеты по одной; готовые строки пропускаем, каждую новую сразу сохраняем. */
export async function scan(
  state: State, check: (token: Token) => Promise<Row>, save: (state: State) => void,
): Promise<void> {
  for (const token of state.tokens) {
    const done = state.rows[token.coinType];
    if (done && done.status !== 'failed') continue;
    state.rows[token.coinType] = await check(token);
    save(state);
  }
}

const LABEL: Record<Row['status'], string> = {
  checked: 'проверен', launchpad: 'лаунчпад', unchecked: 'unknown', failed: 'не проверено',
};

const pct = (value: number | null) => (value === null ? '—' : value.toFixed(2));

/** Проверенные — по доле связанных кошельков, затем по потере; остальные ниже, отдельными строками. */
export function table(rows: Row[]): string {
  const rank = (r: Row) => (r.clustersPct === null ? -1 : r.clustersPct);
  const sorted = [...rows].sort((a, b) => rank(b) - rank(a) || (b.lossPct ?? -1) - (a.lossPct ?? -1));
  const lines = sorted.map((r) =>
    `| ${r.symbol} | ${pct(r.clustersPct)} | ${pct(r.creatorPct)} | ${pct(r.largestPct)} | ${pct(r.lossPct)} | ${pct(r.holderPct)} `
    + `| ${LABEL[r.status]}${r.note ? `: ${r.note}` : ''} | ${r.coinType} |`);
  return [
    `| Токен | Кластеры, % | Создатель, % | Крупнейший кластер, % | Потеря за ним на $${DEFAULT_AMOUNT_USD}, % | Крупнейший держатель, % | Итог | Тип |`,
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...lines,
  ].join('\n');
}
