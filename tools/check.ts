// `npm run check`: сверка расчётов с живой сетью; код выхода 1 — есть расхождение.
// `npm run check -- --record` заодно перезаписывает tests/fixtures/lofi/.
import { writeFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { buildCurves } from '../lib/curve.ts';
import { createQuoter } from '../lib/market.ts';
import type { Quoter } from '../src/contracts/market.ts';
import { compare, LOFI } from './lofi.ts';

const quoter = createQuoter({
  client: new SuiGrpcClient({ network: 'mainnet', baseUrl: process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io:443' }),
  signer: `0x${'0'.repeat(64)}`,
});

// Quoter всегда исключает CETUS_TIDE (contracts/market.md), а эталон снят с настройками роутера по умолчанию:
// на время такого замера убираем список providers из запроса. Наборы идут по очереди, не параллельно.
async function withDefaultProviders<T>(run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.pathname.endsWith('/find_routes')) return original(input, init);
    url.searchParams.delete('providers');
    return original(url, init);
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

async function lofi(fixture: string): Promise<{ ok: boolean; report: string }> {
  const dexes = new Set<string>();
  const spy: Quoter = {
    async quote(from, to, amountIn) {
      const quote = await quoter.quote(from, to, amountIn);
      quote?.dexes.forEach((dex) => dexes.add(dex));
      return quote;
    },
  };
  // X_max = 1% выпуска (A-15).
  const curves = await buildCurves(spy, LOFI, LOFI.supply / 100);
  if (!curves) return { ok: false, report: 'кривые не построены: нет маршрута' };
  if (process.argv.includes('--record')) {
    writeFileSync(`tests/fixtures/lofi/${fixture}.json`, `${JSON.stringify(curves, null, 1)}\n`);
  }
  const { ok, report } = compare(curves);
  return { ok, report: `${report}\nDEX в маршрутах: ${[...dexes].sort().join(', ')}` };
}

// AC-18 требует воспроизвести эталон роутером по умолчанию; значения без CETUS_TIDE снимаются рядом (A-8),
// на код выхода не влияют. Новые проверки (AC-12, AC-3) добавляются в этот список.
const checks: { name: string; required: boolean; run: () => Promise<{ ok: boolean; report: string }> }[] = [
  { name: '$LOFI, роутер по умолчанию', required: true, run: () => withDefaultProviders(() => lofi('default')) },
  { name: '$LOFI, без CETUS_TIDE (для сведения)', required: false, run: () => lofi('no-tide') },
];

for (const check of checks) {
  try {
    const { ok, report } = await check.run();
    console.log(`\n== ${check.name}\n${report}`);
    if (!ok && check.required) process.exitCode = 1;
  } catch (error) {
    console.log(`\n== ${check.name}\nне выполнено: ${String(error)}`);
    process.exitCode = 1;
  }
}
