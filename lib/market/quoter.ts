// Котировки Cetus Aggregator, findRouters (V3). SPEC §6.1, ADR-0005.
import { AggregatorClient, AggregatorServerErrorCode, Env, getAllProviders, type Path } from '@cetusprotocol/aggregator-sdk';
import type { Quoter } from '../../src/contracts/market.ts';
import { MAX_CONCURRENT_QUOTES } from '../thresholds.ts';
import { retry429, UpstreamError } from './retry.ts';

// ponytail: сам fetch не отменяется (SDK не принимает signal), он доживает в фоне до таймаутов undici.
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new UpstreamError(`Cetus Aggregator: нет ответа за ${ms} мс`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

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

type Deps = Pick<ConstructorParameters<typeof AggregatorClient>[0], 'client' | 'signer'> & {
  timeoutMs?: number;
  /** DEX, среди которых ищем маршрут; по умолчанию все. TIDE исключается в любом случае. */
  providers?: string[];
};

// timeoutMs — не порог из ТЗ, а защита слота: у SDK нет ни таймаута, ни AbortSignal (как в lib/sui/reader.ts).
export function createQuoter({ timeoutMs = 10_000, providers: wanted = getAllProviders(), ...deps }: Deps): Quoter {
  const aggregator = new AggregatorClient({ ...deps, env: Env.Mainnet });
  const providers = wanted.filter((p) => !/TIDE/.test(p));
  // Пустой список SDK не отправляет вовсе, и API ищет по всем DEX, включая TIDE.
  if (providers.length === 0) throw new Error('createQuoter: пустой список providers');

  return {
    async quote(from, to, amountIn) {
      const route = await limit(() =>
        retry429(
          () => withTimeout(aggregator.findRouters({ from, target: to, amount: amountIn, byAmountIn: true, providers }), timeoutMs),
          (r) => r?.error?.code === AggregatorServerErrorCode.RateLimitExceeded,
        ),
      ).catch((cause: unknown) => {
        // SDK бросает и сам: например, SyntaxError на ответе 200 не с JSON.
        if (cause instanceof UpstreamError) throw cause;
        throw new UpstreamError(`Cetus Aggregator: ${String(cause)}`, { cause });
      });
      // SDK возвращает null, когда fetch упал: это «API не ответил», а не «нет маршрута».
      if (!route) throw new UpstreamError('Cetus Aggregator не ответил');
      // HoneyPotScam (код API 4040) — тоже «маршрута нет»: по SPEC §5.2 это danger, а не unknown.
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
