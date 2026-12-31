import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cached, createStore, memoryStore } from "../../lib/cache.ts";
import { ApiFailure } from "../../lib/http.ts";

beforeEach(() => vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const down = () => Promise.reject(new ApiFailure("UPSTREAM_UNAVAILABLE", "no response"));

test("an answer lives for its TTL, then is computed again", async () => {
  const store = memoryStore();
  const compute = vi.fn(async () => ({ n: compute.mock.calls.length, raw: 5n }));
  const read = () => cached(store, "token", "a", 60, compute);
  expect((await read()).value).toEqual({ n: 1, raw: "5" });
  vi.advanceTimersByTime(59_000);
  expect(await read()).toEqual({ value: { n: 1, raw: "5" }, at: "2026-01-01T00:00:00.000Z", stale: false });
  vi.advanceTimersByTime(1_000);
  expect((await read()).value.n).toBe(2);
});

test("two simultaneous requests share one computation, different inputs do not", async () => {
  const store = memoryStore();
  const compute = vi.fn(async () => 1);
  await Promise.all(["a", "a", "b"].map((input) => cached(store, "token", input, 60, compute)));
  expect(compute).toHaveBeenCalledTimes(2);
});

test("the parts of an answer: a later caller hears them from the start, a cached answer has none", async () => {
  const store = memoryStore();
  let end = () => {};
  const compute = (say: (part: string) => void) => new Promise<number>((resolve) => {
    say("first");
    end = () => { say("second"); resolve(1); };
  });
  const heard: Record<string, string[]> = { early: [], late: [], cached: [] };
  const read = (who: string) => cached<number, string>(store, "wallet", "a", 60, compute, undefined, (part) => heard[who]!.push(part));
  const early = read("early");
  await vi.advanceTimersByTimeAsync(0);
  expect(heard.early).toEqual(["first"]);
  const late = read("late");
  expect(heard.late).toEqual(["first"]);
  end();
  expect([(await early).value, (await late).value, (await read("cached")).value]).toEqual([1, 1, 1]);
  expect(heard).toEqual({ early: ["first", "second"], late: ["first", "second"], cached: [] });
});

test("source failure with an old cache entry returns the old data with its time", async () => {
  const store = memoryStore();
  await cached(store, "token", "a", 60, async () => "old");
  vi.advanceTimersByTime(3_600_000);
  expect(await cached(store, "token", "a", 60, down)).toEqual({ value: "old", at: "2026-01-01T00:00:00.000Z", stale: true });
  await expect(cached(store, "token", "b", 60, down)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  const gone = () => Promise.reject(new ApiFailure("TOKEN_NOT_FOUND", "gone"));
  await expect(cached(store, "token", "a", 60, gone)).rejects.toMatchObject({ code: "TOKEN_NOT_FOUND" });
});

test("an unavailable store does not break the computation", async () => {
  const broken = () => Promise.reject(new Error("redis down"));
  const store = { get: broken, set: broken, incr: broken };
  expect((await cached(store, "token", "a", 60, async () => 7)).value).toBe(7);
});

test("with REDIS_URL and REDIS_TOKEN it goes to Upstash and sets TTLs", async () => {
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

test("a hung Redis is aborted on timeout, without retries", async () => {
  // Fake timers do not drive AbortSignal.timeout, so the timeout is triggered by hand.
  const expired = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(expired.signal);
  const fetch = vi.fn((_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    }));
  vi.stubGlobal("fetch", fetch);
  const read = createStore({ REDIS_URL: "https://redis.test", REDIS_TOKEN: "t" }).get("card:1");
  const failed = expect(read).rejects.toThrow("timed out");
  await vi.advanceTimersByTimeAsync(0);
  expired.abort(new Error("timed out"));
  await failed;
  expect(timeout).toHaveBeenCalledWith(1000);
  expect(fetch).toHaveBeenCalledTimes(1);
});
