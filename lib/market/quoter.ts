// Котировки Cetus Aggregator, findRouters (V3). SPEC §6.1, ADR-0005.
import { AggregatorClient, AggregatorServerErrorCode, Env, getAllProviders, type Path } from '@cetusprotocol/aggregator-sdk';
import type { Quoter } from '../../src/contracts/market.ts';
import { MAX_CONCURRENT_QUOTES } from '../thresholds.ts';
import { retry429, UpstreamError } from './retry.ts';

// Лимит общий на процесс: все котировки идут в один API.
let active = 0;
const waiting: (() => void)[] = [];

async function limit<T>(run: () => Promise<T>): Promise<T> {
  if (active < MAX_CONCURRENT_QUOTES) active++;
  else await new Promise<void>((resolve) => waiting.push(resolve)); // слот передаёт тот, кто освободился
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

/**
 * Комиссия маршрута в процентах: feeRate каждого пула, взвешенный долей входа, которая через него идёт.
 * Сплиты усредняются, хопы складываются.
 */
function routeFeePct(paths: Path[]): number {
  const share = (path: Path): number => {
    const total = paths.filter((p) => p.from === path.from).reduce((sum, p) => sum + Number(p.amountIn), 0);
    const incoming = paths.filter((p) => p.target === path.from);
    const inflow = incoming.length ? incoming.reduce((sum, p) => sum + share(p), 0) : 1;
    return (inflow * Number(path.amountIn)) / total;
  };
  return paths.reduce((fee, path) => fee + share(path) * Number(path.feeRate), 0) * 100;
}

export function createQuoter(deps: Pick<ConstructorParameters<typeof AggregatorClient>[0], 'client' | 'signer'>): Quoter {
  const aggregator = new AggregatorClient({ ...deps, env: Env.Mainnet });
  const providers = getAllProviders().filter((p) => !/TIDE/.test(p));

  return {
    async quote(from, to, amountIn) {
      const route = await limit(() =>
        retry429(
          () => aggregator.findRouters({ from, target: to, amount: amountIn, byAmountIn: true, providers }),
          (r) => r?.error?.code === AggregatorServerErrorCode.RateLimitExceeded,
        ),
      );
      // SDK возвращает null, когда fetch упал: это «API не ответил», а не «нет маршрута».
      if (!route) throw new UpstreamError('Cetus Aggregator не ответил');
      if (route.insufficientLiquidity || route.error?.code === AggregatorServerErrorCode.NotFoundRoute) return null;
      if (route.error) throw new UpstreamError(`Cetus Aggregator: ${route.error.msg}`);
      if (route.paths.length === 0) return null;
      return {
        amountIn: BigInt(route.amountIn.toString()),
        amountOut: BigInt(route.amountOut.toString()),
        feePct: routeFeePct(route.paths),
        dexes: [...new Set(route.paths.map((p) => p.provider))],
        router: route,
        at: new Date().toISOString(),
      };
    },
  };
}
