import { AggregatorClient, AggregatorServerErrorCode, Env, getAllProviders, type Path } from '@cetusprotocol/aggregator-sdk';
import { normalizeStructTag } from '@mysten/sui/utils';
import type { Quoter } from '../../src/contracts/market.ts';
import { MAX_CONCURRENT_QUOTES } from '../thresholds.ts';
import { retry429, UpstreamError } from './retry.ts';

// The SDK takes no signal, so the fetch itself is not cancelled.
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new UpstreamError(`Cetus Aggregator: no response in ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// One limit per process: every quote goes to the same API.
let active = 0;
const waiting: (() => void)[] = [];

async function limit<T>(run: () => Promise<T>): Promise<T> {
  if (active < MAX_CONCURRENT_QUOTES) active++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

/**
 * Splits average, hops add up. A route can contain a cycle (DEEP -> SUI -> DEEP); after
 * paths.length² hops the rest is negligible.
 */
function routeFeePct(paths: Path[]): number {
  const spent = new Map<string, number>();
  for (const p of paths) spent.set(p.from, (spent.get(p.from) ?? 0) + Number(p.amountIn));

  let fee = 0;
  let shares = new Map([[paths[0]!.from, 1]]);
  for (let hop = 0; hop < paths.length ** 2 && shares.size; hop++) {
    const next = new Map<string, number>();
    for (const p of paths) {
      const share = ((shares.get(p.from) ?? 0) * Number(p.amountIn)) / spent.get(p.from)!;
      if (!share) continue;
      fee += share * Number(p.feeRate);
      next.set(p.target, (next.get(p.target) ?? 0) + share);
    }
    shares = next;
  }
  return fee * 100;
}

type Deps = Pick<ConstructorParameters<typeof AggregatorClient>[0], 'client' | 'signer'> & {
  timeoutMs?: number;
  providers?: string[];
};

export function createQuoter({ timeoutMs = 10_000, providers: wanted = getAllProviders(), ...deps }: Deps): Quoter {
  const aggregator = new AggregatorClient({ ...deps, env: Env.Mainnet });
  const providers = wanted.filter((p) => !/TIDE/.test(p));
  // The SDK drops an empty list, and the API then searches every DEX, TIDE included.
  if (providers.length === 0) throw new Error('createQuoter: empty providers list');

  return {
    async quote(from, to, amountIn) {
      // Cetus answers a same-coin request with an error that looks like an outage.
      if (normalizeStructTag(from) === normalizeStructTag(to)) {
        return { amountIn, amountOut: amountIn, feePct: 0, dexes: [], router: null, at: new Date().toISOString() };
      }
      const route = await limit(() =>
        retry429(
          () => withTimeout(aggregator.findRouters({ from, target: to, amount: amountIn, byAmountIn: true, providers }), timeoutMs),
          (r) => r?.error?.code === AggregatorServerErrorCode.RateLimitExceeded,
        ),
      ).catch((cause: unknown) => {
        if (cause instanceof UpstreamError) throw cause;
        throw new UpstreamError(`Cetus Aggregator: ${String(cause)}`, { cause });
      });
      // null means that fetch failed, not "no route".
      if (!route) throw new UpstreamError('Cetus Aggregator did not respond');
      // HoneyPotScam (API code 4040) is "no route" too: danger, not unknown.
      const noRoute = [AggregatorServerErrorCode.NotFoundRoute, AggregatorServerErrorCode.HoneyPotScam];
      if (route.insufficientLiquidity || (route.error && noRoute.includes(route.error.code))) return null;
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
