import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cached, createStore, memoryStore } from "../../lib/cache.ts";
import { ApiFailure } from "../../lib/http.ts";

beforeEach(() => vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const down = () => Promise.reject(new ApiFailure("UPSTREAM_UNAVAILABLE", "нет ответа"));

test("ответ живёт свой срок, потом считается заново", async () => {
  const store = memoryStore();
  const compute = vi.fn(async () => ({ n: compute.mock.calls.length, raw: 5n }));
  const read = () => cached(store, "token", "a", 60, compute);
  expect((await read()).value).toEqual({ n: 1, raw: "5" });
  vi.advanceTimersByTime(59_000);
  expect(await read()).toEqual({ value: { n: 1, raw: "5" }, at: "2026-01-01T00:00:00.000Z", stale: false });
  vi.advanceTimersByTime(1_000);
  expect((await read()).value.n).toBe(2);
});

test("два одновременных запроса — один расчёт, разные входы — разные", async () => {
  const store = memoryStore();
  const compute = vi.fn(async () => 1);
  await Promise.all(["a", "a", "b"].map((input) => cached(store, "token", input, 60, compute)));
  expect(compute).toHaveBeenCalledTimes(2);
});

test("отказ источника при старом кэше — старые данные с их временем", async () => {
  const store = memoryStore();
  await cached(store, "token", "a", 60, async () => "старое");
  vi.advanceTimersByTime(3_600_000);
  expect(await cached(store, "token", "a", 60, down)).toEqual({ value: "старое", at: "2026-01-01T00:00:00.000Z", stale: true });
  await expect(cached(store, "token", "b", 60, down)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  const gone = () => Promise.reject(new ApiFailure("TOKEN_NOT_FOUND", "нет"));
  await expect(cached(store, "token", "a", 60, gone)).rejects.toMatchObject({ code: "TOKEN_NOT_FOUND" });
});

test("недоступное хранилище не роняет расчёт", async () => {
  const broken = () => Promise.reject(new Error("redis down"));
  const store = { get: broken, set: broken, incr: broken };
  expect((await cached(store, "token", "a", 60, async () => 7)).value).toBe(7);
});

test("с REDIS_URL и REDIS_TOKEN ходит в Upstash и ставит сроки", async () => {
  vi.useRealTimers();
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as unknown[];
    sent.push(body);
    return Response.json(Array.isArray(body[0]) ? [{ result: 3 }, { result: 0 }] : { result: "OK" });
  });
  const store = createStore({ REDIS_URL: "https://redis.test", REDIS_TOKEN: "t" });
  await store.set("card:1", "{}", 90);
  expect(await store.incr("rate:check:ip", 60)).toBe(3);
  expect(sent).toEqual([
    ["set", "card:1", "{}", "ex", 90],
    [["incr", "rate:check:ip"], ["expire", "rate:check:ip", 60, "NX"]],
  ]);
});

test("зависший Redis прерывается по сроку, без повторов", async () => {
  // AbortSignal.timeout фейковым таймерам не подчиняется — срок «истекает» вручную.
  const expired = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(expired.signal);
  const fetch = vi.fn((_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    }));
  vi.stubGlobal("fetch", fetch);
  const read = createStore({ REDIS_URL: "https://redis.test", REDIS_TOKEN: "t" }).get("card:1");
  const failed = expect(read).rejects.toThrow("срок вышел");
  await vi.advanceTimersByTimeAsync(0);
  expired.abort(new Error("срок вышел"));
  await failed;
  expect(timeout).toHaveBeenCalledWith(1000);
  expect(fetch).toHaveBeenCalledTimes(1);
});
