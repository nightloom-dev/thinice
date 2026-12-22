// `npm run scan`: 100 пулов Sui по объёму → монеты → кластеры и потеря за ними (AC-19).
// Прогресс — в .longhaul/tmp/scan.json: повторный запуск продолжает, `-- --fresh` начинает заново.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { cached, createStore } from '../lib/cache.ts';
import { createMarketData, createQuoter } from '../lib/market.ts';
import { createSuiReader } from '../lib/sui.ts';
import { CLUSTERS_CACHE_TTL_SEC } from '../lib/thresholds.ts';
import { scan, scanToken, table, TOP_POOLS, topTokens, type State, type TopPools } from './scan-core.ts';

const DIR = '.longhaul/tmp';
const FILE = `${DIR}/scan.json`;
const PAGE = 20; // столько пулов GeckoTerminal отдаёт на странице

const demoKey = process.env.COINGECKO_API_KEY;
const gecko = demoKey ? 'https://api.coingecko.com/api/v3/onchain' : 'https://api.geckoterminal.com/api/v2';
// Без ключа GeckoTerminal пускает около 5 запросов в минуту, с Demo-ключом — 100 (A-5).
const geckoGapMs = demoKey ? 700 : 12_500;
const nodeGapMs = 30_000 / 100; // лимит ноды: 100 запросов за 30 с

const graphql = process.env.SUI_GRAPHQL_URL || 'https://graphql.mainnet.sui.io/graphql';
// Запросы к ноде считаем на входе в fetch; внутри не ждём, чтобы не съесть таймаут читателя.
let nodeRequests = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  if (String(input instanceof Request ? input.url : input) === graphql) nodeRequests++;
  return realFetch(input, init);
};

const deps = {
  sui: createSuiReader({ url: graphql }),
  market: createMarketData({ baseUrl: gecko, demoKey }),
  quoter: createQuoter({
    client: new SuiGrpcClient({ network: 'mainnet', baseUrl: process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io:443' }),
    signer: `0x${'0'.repeat(64)}`,
  }),
};
// Без Redis писать некуда: память процесса никто не прочитает.
const store = process.env.REDIS_URL ? createStore(process.env) : null;

function save(state: State): void {
  writeFileSync(`${FILE}.new`, `${JSON.stringify(state, null, 1)}\n`);
  renameSync(`${FILE}.new`, FILE);
}

async function topPage(page: number): Promise<TopPools> {
  const url = `${gecko}/networks/sui-network/pools?page=${page}&sort=h24_volume_usd_desc&include=base_token,quote_token`;
  const response = await fetch(url, {
    headers: { accept: 'application/json', ...(demoKey && { 'x-cg-demo-api-key': demoKey }) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`GeckoTerminal: HTTP ${response.status} на странице ${page}, запустите ещё раз позже`);
  return (await response.json()) as TopPools;
}

mkdirSync(DIR, { recursive: true });
let state: State;
if (existsSync(FILE) && !process.argv.includes('--fresh')) {
  state = JSON.parse(readFileSync(FILE, 'utf8')) as State;
} else {
  const pages: TopPools[] = [];
  for (let page = 1; page <= TOP_POOLS / PAGE; page++) {
    pages.push(await topPage(page));
    await sleep(geckoGapMs);
  }
  state = { tokens: topTokens(pages), rows: {} };
  save(state);
}

await scan(state, async (token) => {
  const started = Date.now();
  const before = nodeRequests;
  const { row, report } = await scanToken(deps, token);
  // Ключ маршрута /api/clusters (contracts/api.md): отказ Redis cached() глотает сам.
  if (store && report) await cached(store, 'clusters', token.coinType, CLUSTERS_CACHE_TTL_SEC, async () => report);
  console.log(`${Object.keys(state.rows).length + 1}/${state.tokens.length} ${row.symbol}: ${row.status}, кластеры ${row.clustersPct?.toFixed(2) ?? '—'}%`);
  const pause = Math.max(geckoGapMs, (nodeRequests - before) * nodeGapMs) - (Date.now() - started);
  if (pause > 0) await sleep(pause);
  return row;
}, save);

const rows = state.tokens.flatMap((t) => state.rows[t.coinType] ?? []);
console.log(`\n${table(rows)}`);
console.log(`\nМонет: ${rows.length}, не проверено из-за отказа источника: ${rows.filter((r) => r.status === 'failed').length}. JSON: ${FILE}`);
