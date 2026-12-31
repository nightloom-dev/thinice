import { Redis } from "@upstash/redis";
import type { Check, Stamp } from "../src/contracts/common.ts";
import type { MarketData, Pool } from "../src/contracts/market.ts";
import type { SuiReader } from "../src/contracts/sui.ts";
import { STALE_TTL_SEC } from "./thresholds.ts";

export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  /** Only the first call sets the expiry. */
  incr(key: string, ttlSec: number): Promise<number>;
}

export type Json<T> = T extends bigint ? string : T extends object ? { [K in keyof T]: Json<T[K]> } : T;

export const toJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v));

export function memoryStore(): Store {
  const map = new Map<string, { value: string; until: number }>();
  const live = (key: string) => {
    const hit = map.get(key);
    if (hit && hit.until <= Date.now()) map.delete(key);
    return map.get(key);
  };
  const put = (key: string, value: string, ttlSec: number) => map.set(key, { value, until: Date.now() + ttlSec * 1000 });
  return {
    async get(key) {
      return live(key)?.value ?? null;
    },
    async set(key, value, ttlSec) {
      put(key, value, ttlSec);
    },
    async incr(key, ttlSec) {
      const hit = live(key);
      if (!hit) {
        put(key, "1", ttlSec);
        return 1;
      }
      hit.value = String(Number(hit.value) + 1);
      return Number(hit.value);
    },
  };
}

function redisStore(url: string, token: string): Store {
  // No retries and a short timeout: a Redis outage must not eat the route's time. signal is a function
  // because with a ready-made one the client returns null on abort instead of throwing.
  const redis = new Redis({
    url, token, automaticDeserialization: false, enableAutoPipelining: false,
    retry: false, signal: () => AbortSignal.timeout(1000),
  });
  return {
    get: (key) => redis.get<string>(key),
    async set(key, value, ttlSec) {
      await redis.set(key, value, { ex: ttlSec });
    },
    async incr(key, ttlSec) {
      const [count] = await redis.multi().incr(key).expire(key, ttlSec, "NX").exec<[number, number]>();
      return count;
    },
  };
}

export function createStore(env: Record<string, string | undefined>): Store {
  return env.REDIS_URL && env.REDIS_TOKEN ? redisStore(env.REDIS_URL, env.REDIS_TOKEN) : memoryStore();
}

/** On globalThis so that Next routes and pages share memory when there is no Redis. */
export function sharedStore(): Store {
  const holder = globalThis as { thiniceStore?: Store };
  return (holder.thiniceStore ??= createStore(process.env));
}

export interface Cached<T> {
  value: Json<T>;
  at: string;
  stale: boolean;
}

// Not the source's fault, so never answered with old data.
const FINAL_CODES: unknown[] = ["INVALID_INPUT", "TOKEN_NOT_FOUND", "NO_MARKET", "RATE_LIMITED"];

/** said: what the computation has told before it is done. Who asks later hears it from the start. */
interface Flight { answer: Promise<unknown>; said: unknown[]; ears: ((part: unknown) => void)[] }
const flights = new WeakMap<Store, Map<string, Flight>>();

async function load<T>(
  store: Store, key: string, ttlSec: number, compute: () => Promise<T>, ttlOf?: (value: T) => number,
): Promise<Cached<T>> {
  const raw = await store.get(key).catch(() => null);
  const old = raw === null ? null : (JSON.parse(raw) as { value: Json<T>; at: string; ttlSec?: number });
  if (old && Date.now() - Date.parse(old.at) < (old.ttlSec ?? ttlSec) * 1000) {
    return { value: old.value, at: old.at, stale: false };
  }
  try {
    const computed = await compute();
    const entry = { value: JSON.parse(toJson(computed)) as Json<T>, at: new Date().toISOString() };
    const fresh = ttlOf?.(computed) ?? ttlSec;
    // Outlives its freshness, so there is something to serve when the source fails.
    await store.set(key, toJson({ ...entry, ttlSec: fresh }), fresh + STALE_TTL_SEC).catch(() => {});
    return { ...entry, stale: false };
  } catch (error) {
    if (!old || FINAL_CODES.includes((error as { code?: unknown }).code)) throw error;
    return { value: old.value, at: old.at, stale: true };
  }
}

/** hear: the parts that the computation says on its way. From the cache there are none. */
export function cached<T, P = never>(
  store: Store, route: string, input: string, ttlSec: number, compute: (say: (part: P) => void) => Promise<T>,
  ttlOf?: (value: T) => number, hear?: (part: P) => void,
): Promise<Cached<T>> {
  const key = `cache:${route}:${input}`;
  const running = flights.get(store) ?? new Map<string, Flight>();
  flights.set(store, running);
  let flight = running.get(key);
  if (!flight) {
    const said: unknown[] = [], ears: Flight["ears"] = [];
    const say = (part: P) => {
      said.push(part);
      for (const ear of ears) ear(part);
    };
    flight = { said, ears, answer: load(store, key, ttlSec, () => compute(say), ttlOf).finally(() => running.delete(key)) };
    running.set(key, flight);
  }
  if (hear) {
    const ear = hear as (part: unknown) => void;
    flight.said.forEach((part) => ear(part));
    flight.ears.push(ear);
  }
  return flight.answer as Promise<Cached<T>>;
}

export async function within<T>(promise: Promise<T>, ms: number): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => { timer = setTimeout(resolve, ms, "late"); });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One request and one outcome per coin: with separate ones GeckoTerminal can answer
 * one route and return 429 to the other.
 */
export function sharePools<M extends MarketData>(market: M): M {
  const holder = globalThis as { thinicePools?: Map<string, Promise<Pool[]>> };
  const running = (holder.thinicePools ??= new Map());
  return {
    ...market,
    pools(coinType: string) {
      let flight = running.get(coinType);
      if (!flight) {
        flight = market.pools(coinType).finally(() => running.delete(coinType));
        running.set(coinType, flight);
      }
      return flight;
    },
  };
}

/** Returns expired values too. null: missing, or Redis is down. */
export async function peek<T>(store: Store, route: string, input: string): Promise<Json<T> | null> {
  const raw = await store.get(`cache:${route}:${input}`).catch(() => null);
  return raw === null ? null : (JSON.parse(raw) as { value: Json<T> }).value;
}

/** Parts of a response turn a source failure into unknown by themselves, so cached() can't see it. This records it. */
export function sourceWatch() {
  let failed = false;
  const fail = (error: unknown): never => {
    failed = true;
    throw error;
  };
  const watch = (sui: SuiReader): SuiReader => ({
    query: <T>(document: string, variables?: Record<string, unknown>) => sui.query<T>(document, variables).catch(fail),
    batch: <I, T>(items: I[], fragment: (item: I) => string, size: number) =>
      sui.batch<I, T>(items, fragment, size).catch(fail),
    simulate: (tx, options) => sui.simulate(tx, options),
  });
  const mark = () => {
    failed = true;
  };
  return { fail, mark, watch, failed: () => failed };
}

// unknown ranks below ok: any fresh answer beats not knowing.
const STRICTNESS: Record<Check["status"], number> = { unknown: 0, ok: 1, warn: 2, danger: 3 };

/** After a source failure the previous part is better only if it has fewer unknowns and no fresh check is stricter. */
export function orPrevious<T extends { stamp: Stamp }>(
  fresh: T, old: T | undefined, failed: boolean, checks: (part: T) => Check[],
): T {
  if (!failed || !old || Date.now() - Date.parse(old.stamp.at) >= STALE_TTL_SEC * 1000) return fresh;
  const unknowns = (part: T) => checks(part).filter((check) => check.status === "unknown").length;
  const previous = new Map(checks(old).map((check) => [check.id, STRICTNESS[check.status]]));
  const stricter = checks(fresh).some((check) => STRICTNESS[check.status] > (previous.get(check.id) ?? 0));
  return !stricter && unknowns(old) < unknowns(fresh) ? old : fresh;
}
