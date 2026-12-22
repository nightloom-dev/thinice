// `npm run check -- --record` also rewrites tests/fixtures/lofi/.
import { writeFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { buildCurves } from '../lib/curve.ts';
import { createQuoter } from '../lib/market.ts';
import { createSuiReader } from '../lib/sui.ts';
import type { Quoter } from '../src/contracts/market.ts';
import { withDefaultProviders } from './default-providers.ts';
import { compare, LOFI } from './lofi.ts';
import { compareQueue, LOFI_QUEUE } from './queue.ts';
import { timeRoutes } from './routes.ts';

const quoter = createQuoter({
  client: new SuiGrpcClient({ network: 'mainnet', baseUrl: process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io:443' }),
  signer: `0x${'0'.repeat(64)}`,
});

async function lofi(fixture: string): Promise<{ ok: boolean; report: string }> {
  const dexes = new Set<string>();
  const spy: Quoter = {
    async quote(from, to, amountIn) {
      const quote = await quoter.quote(from, to, amountIn);
      quote?.dexes.forEach((dex) => dexes.add(dex));
      return quote;
    },
  };
  const curves = await buildCurves(spy, LOFI, LOFI.supply / 100);
  if (!curves) return { ok: false, report: 'no curves: no route' };
  if (process.argv.includes('--record')) {
    writeFileSync(`tests/fixtures/lofi/${fixture}.json`, `${JSON.stringify(curves, null, 1)}\n`);
  }
  const { ok, report } = compare(curves);
  return { ok, report: `${report}\nDEXes in routes: ${[...dexes].sort().join(', ')}` };
}

// The reference was taken with the default router, CETUS_TIDE included.
const checks: { name: string; required: boolean; run: () => Promise<{ ok: boolean; report: string }> }[] = [
  { name: '$LOFI, default router', required: true, run: () => withDefaultProviders(() => lofi('default')) },
  { name: '$LOFI, without CETUS_TIDE (for information)', required: false, run: () => lofi('no-tide') },
  {
    name: 'curve against simulation',
    required: true,
    run: () => compareQueue(
      createSuiReader({ url: process.env.SUI_GRAPHQL_URL || 'https://graphql.mainnet.sui.io/graphql' }),
      LOFI_QUEUE,
    ),
  },
  {
    name: 'route times',
    required: true,
    run: async () => process.env.CHECK_URL
      ? timeRoutes(process.env.CHECK_URL, LOFI.type)
      : { ok: true, report: 'skipped: CHECK_URL is not set' },
  },
];

for (const check of checks) {
  try {
    const { ok, report } = await check.run();
    console.log(`\n== ${check.name}\n${report}`);
    if (!ok && check.required) process.exitCode = 1;
  } catch (error) {
    console.log(`\n== ${check.name}\nfailed: ${String(error)}`);
    process.exitCode = 1;
  }
}
