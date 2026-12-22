// Кэш, счётчики лимитов и «один расчёт на всех» (ADR-0009). Ключи — contracts/api.md, «Ключи Redis».
import { Redis } from "@upstash/redis";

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

/** Сколько просроченный ответ ещё годится при отказе источника. */
export const STALE_TTL_SEC = 86_400;

// ponytail: общий расчёт — в пределах одного инстанса; между инстансами понадобится блокировка в Redis.
const flights = new WeakMap<Store, Map<string, Promise<unknown>>>();

async function load<T>(store: Store, key: string, ttlSec: number, compute: () => Promise<T>): Promise<Cached<T>> {
  // Недоступный Redis не роняет ответ: считаем без кэша.
  const raw = await store.get(key).catch(() => null);
  const old = raw === null ? null : (JSON.parse(raw) as { value: Json<T>; at: string });
  if (old && Date.now() - Date.parse(old.at) < ttlSec * 1000) return { ...old, stale: false };
  try {
    const entry = { value: JSON.parse(toJson(await compute())) as Json<T>, at: new Date().toISOString() };
    // Ключ живёт на сутки дольше срока свежести, чтобы было что отдать при отказе источника.
    await store.set(key, toJson(entry), ttlSec + STALE_TTL_SEC).catch(() => {});
    return { ...entry, stale: false };
  } catch (error) {
    if (!old || FINAL_CODES.includes((error as { code?: unknown }).code)) throw error;
    return { ...old, stale: true };
  }
}

/** Ответ маршрута из кэша `cache:<маршрут>:<вход>`; одновременные одинаковые запросы ждут один расчёт. */
export function cached<T>(
  store: Store, route: string, input: string, ttlSec: number, compute: () => Promise<T>,
): Promise<Cached<T>> {
  const key = `cache:${route}:${input}`;
  const running = flights.get(store) ?? new Map<string, Promise<unknown>>();
  flights.set(store, running);
  let flight = running.get(key) as Promise<Cached<T>> | undefined;
  if (!flight) {
    flight = load(store, key, ttlSec, compute).finally(() => running.delete(key));
    running.set(key, flight);
  }
  return flight;
}

/** Значение из кэша другого маршрута, любой свежести; ничего не считает. Нет или Redis недоступен — null. */
export async function peek<T>(store: Store, route: string, input: string): Promise<Json<T> | null> {
  const raw = await store.get(`cache:${route}:${input}`).catch(() => null);
  return raw === null ? null : (JSON.parse(raw) as { value: Json<T> }).value;
}
