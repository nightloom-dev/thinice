// A repeated run continues from .cache/; `npm run scan -- --fresh` starts over, `-- --holders
// <coinType>` reads every holder of one coin.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { isValidStructTag, normalizeStructTag } from '@mysten/sui/utils';
import { cached, createStore } from '../lib/cache.ts';
import { createMarketData, createQuoter } from '../lib/market.ts';
import { createSuiReader } from '../lib/sui.ts';
import { CLUSTERS_CACHE_TTL_SEC } from '../lib/thresholds.ts';
import { newHolderState, publishHolders, scanHolders, type HolderState } from './holders.ts';
import { scan, scanToken, table, TOP_POOLS, topTokens, type State, type TopPools } from './scan-core.ts';

const DIR = '.cache';
const FILE = `${DIR}/scan.json`;
const PAGE = 20;

const demoKey = process.env.COINGECKO_API_KEY;
const gecko = demoKey ? 'https://api.coingecko.com/api/v3/onchain' : 'https://api.geckoterminal.com/api/v2';
// GeckoTerminal allows about 5 requests per minute without a key, 100 with a Demo key.
const geckoGapMs = demoKey ? 700 : 12_500;
const nodeGapMs = 30_000 / 100; // the node allows 100 requests per 30 s

const graphql = process.env.SUI_GRAPHQL_URL || 'https://graphql.mainnet.sui.io/graphql';
// Only counted: waiting inside fetch would use up the reader's timeout.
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
const store = process.env.REDIS_URL && process.env.REDIS_TOKEN ? createStore(process.env) : null;

function writeJson(file: string, value: unknown): void {
  writeFileSync(`${file}.new`, `${JSON.stringify(value, null, 1)}\n`);
  renameSync(`${file}.new`, file);
}
const save = (state: State) => writeJson(FILE, state);

async function holders(arg: string | undefined): Promise<void> {
  if (!arg || !isValidStructTag(arg)) throw new Error('coin type required: npm run scan -- --holders 0x…::module::TYPE');
  const coinType = normalizeStructTag(arg);
  const file = `${DIR}/holders-${createHash('sha256').update(coinType).digest('hex').slice(0, 16)}.json`;
  const state = existsSync(file) && !process.argv.includes('--fresh')
    ? (JSON.parse(readFileSync(file, 'utf8')) as HolderState)
    : newHolderState(coinType);
  if (state.stamp) console.log(`Already scanned at ${state.stamp.at}; use --fresh for a new scan`);
  const result = await scanHolders(deps.sui, state, {
    sleep, save: (s) => writeJson(file, s), gapMs: nodeGapMs, log: console.log,
  });
  console.log(result.top.map((h, i) => `${i + 1}. ${h.address} ${h.supplyPct}% (${h.tokens})`).join('\n'));
  console.log(`\nCoin objects: ${result.objects}. JSON: ${file}`);
  console.log(await publishHolders(store, coinType, result));
}

async function topPage(page: number): Promise<TopPools> {
  const url = `${gecko}/networks/sui-network/pools?page=${page}&sort=h24_volume_usd_desc&include=base_token,quote_token`;
  const response = await fetch(url, {
    headers: { accept: 'application/json', ...(demoKey && { 'x-cg-demo-api-key': demoKey }) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`GeckoTerminal: HTTP ${response.status} on page ${page}, run it again later`);
  return (await response.json()) as TopPools;
}

mkdirSync(DIR, { recursive: true });
const holdersAt = process.argv.indexOf('--holders');
if (holdersAt !== -1) {
  await holders(process.argv[holdersAt + 1]);
  process.exit(0);
}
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
  // The same key as /api/clusters.
  if (store && report) await cached(store, 'clusters', token.coinType, CLUSTERS_CACHE_TTL_SEC, async () => report);
  console.log(`${Object.keys(state.rows).length + 1}/${state.tokens.length} ${row.symbol}: ${row.status}, clusters ${row.clustersPct?.toFixed(2) ?? '—'}%`);
  const pause = Math.max(geckoGapMs, (nodeRequests - before) * nodeGapMs) - (Date.now() - started);
  if (pause > 0) await sleep(pause);
  return row;
}, save);

const rows = state.tokens.flatMap((t) => state.rows[t.coinType] ?? []);
console.log(`\n${table(rows)}`);
console.log(`\nCoins: ${rows.length}, not checked because a source failed: ${rows.filter((r) => r.status === 'failed').length}. JSON: ${FILE}`);
