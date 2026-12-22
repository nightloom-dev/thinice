// Кэш, счётчики лимитов и «один расчёт на всех» (ADR-0009). Ключи — contracts/api.md, «Ключи Redis».
import { Redis } from "@upstash/redis";
import type { Check, Stamp } from "../src/contracts/common.ts";
import type { MarketData, Pool } from "../src/contracts/market.ts";
import type { SuiReader } from "../src/contracts/sui.ts";
import { STALE_TTL_SEC } from "./thresholds.ts";

export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  /** +1 к счётчику; срок жизни ставит только первое обращение. */
  incr(key: string, ttlSec: number): Promise<number>;
}

/** Значение после JSON: bigint становится десятичной строкой (contracts/common.md, «Единицы»). */
export type Json<T> = T extends bigint ? string : T extends object ? { [K in keyof T]: Json<T[K]> } : T;

export const toJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v));

export function memoryStore(): Store {
  // ponytail: просроченные ключи удаляются только при обращении — это запасной вариант для локального запуска.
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
  // Строки храним и читаем как есть: разбор JSON — наш.
  // Без повторов и со сроком на запрос: отказ Redis не должен съедать время маршрута (SPEC §9).
  // signal — функцией: с готовым сигналом клиент при отмене отдаёт null вместо ошибки.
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

/** Одно хранилище на процесс; globalThis — чтобы маршруты и страницы Next делили память без Redis. */
export function sharedStore(): Store {
  const holder = globalThis as { thiniceStore?: Store };
  return (holder.thiniceStore ??= createStore(process.env));
}

export interface Cached<T> {
  value: Json<T>;
  at: string;       // когда посчитано
  stale: boolean;   // источник отказал, отдан просроченный ответ
}

// Ошибки, в которых источник не виноват: старыми данными их не подменяем.
const FINAL_CODES: unknown[] = ["INVALID_INPUT", "TOKEN_NOT_FOUND", "NO_MARKET", "RATE_LIMITED"];

// ponytail: общий расчёт — в пределах одного инстанса; между инстансами понадобится блокировка в Redis.
const flights = new WeakMap<Store, Map<string, Promise<unknown>>>();

async function load<T>(
  store: Store, key: string, ttlSec: number, compute: () => Promise<T>, ttlOf?: (value: T) => number,
): Promise<Cached<T>> {
  // Недоступный Redis не роняет ответ: считаем без кэша.
  const raw = await store.get(key).catch(() => null);
  const old = raw === null ? null : (JSON.parse(raw) as { value: Json<T>; at: string; ttlSec?: number });
  if (old && Date.now() - Date.parse(old.at) < (old.ttlSec ?? ttlSec) * 1000) {
    return { value: old.value, at: old.at, stale: false };
  }
  try {
    const computed = await compute();
    const entry = { value: JSON.parse(toJson(computed)) as Json<T>, at: new Date().toISOString() };
    const fresh = ttlOf?.(computed) ?? ttlSec;
    // Ключ живёт на сутки дольше срока свежести, чтобы было что отдать при отказе источника.
    await store.set(key, toJson({ ...entry, ttlSec: fresh }), fresh + STALE_TTL_SEC).catch(() => {});
    return { ...entry, stale: false };
  } catch (error) {
    if (!old || FINAL_CODES.includes((error as { code?: unknown }).code)) throw error;
    return { value: old.value, at: old.at, stale: true };
  }
}

/**
 * Ответ маршрута из кэша `cache:<маршрут>:<вход>`; одновременные одинаковые запросы ждут один расчёт.
 * `ttlOf` — свой срок свежести для посчитанного ответа, по умолчанию `ttlSec`.
 */
export function cached<T>(
  store: Store, route: string, input: string, ttlSec: number, compute: () => Promise<T>, ttlOf?: (value: T) => number,
): Promise<Cached<T>> {
  const key = `cache:${route}:${input}`;
  const running = flights.get(store) ?? new Map<string, Promise<unknown>>();
  flights.set(store, running);
  let flight = running.get(key) as Promise<Cached<T>> | undefined;
  if (!flight) {
    flight = load(store, key, ttlSec, compute, ttlOf).finally(() => running.delete(key));
    running.set(key, flight);
  }
  return flight;
}

/** "late" — не дождались за `ms`. Сам поиск идёт дальше. */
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
 * Одновременные `pools` по одной монете — один запрос, и ответ или отказ общий: экран зовёт /api/token и
 * /api/clusters разом, и раздельные запросы к GeckoTerminal расходились — один получал пулы, другой 429.
 * globalThis — чтобы маршруты Next делили запрос, как хранилище в sharedStore.
 */
// ponytail: в пределах одного инстанса, как и `flights`; между инстансами остаётся запасной seenPools.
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

/** Значение из кэша другого маршрута, любой свежести; ничего не считает. Нет или Redis недоступен — null. */
export async function peek<T>(store: Store, route: string, input: string): Promise<Json<T> | null> {
  const raw = await store.get(`cache:${route}:${input}`).catch(() => null);
  return raw === null ? null : (JSON.parse(raw) as { value: Json<T> }).value;
}

/**
 * Части ответа сами превращают отказ источника в unknown, и cached() его не видит: отмечаем отказ на входе.
 * `fail` — для `.catch()` на вызове источника; `watch` — тот же читатель, отмечающий отказы query и batch.
 */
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

// Строгость проверки: unknown ниже ok — любой свежий ответ важнее неизвестного.
const STRICTNESS: Record<Check["status"], number> = { unknown: 0, ok: 1, warn: 2, danger: 3 };

/**
 * При отказе источника берём прошлую часть из кэша с её stamp (SPEC §13) — если в ней меньше unknown,
 * она не старше срока просроченного ответа и ни одна свежая проверка не строже прошлой.
 */
export function orPrevious<T extends { stamp: Stamp }>(
  fresh: T, old: T | undefined, failed: boolean, checks: (part: T) => Check[],
): T {
  if (!failed || !old || Date.now() - Date.parse(old.stamp.at) >= STALE_TTL_SEC * 1000) return fresh;
  const unknowns = (part: T) => checks(part).filter((check) => check.status === "unknown").length;
  const previous = new Map(checks(old).map((check) => [check.id, STRICTNESS[check.status]]));
  const stricter = checks(fresh).some((check) => STRICTNESS[check.status] > (previous.get(check.id) ?? 0));
  return !stricter && unknowns(old) < unknowns(fresh) ? old : fresh;
}
