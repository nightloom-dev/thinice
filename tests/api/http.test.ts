import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { memoryStore } from "../../lib/cache.ts";
import { ApiFailure, rateLimit, route } from "../../lib/http.ts";

beforeEach(() => vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const get = (ip = "1.1.1.1") => new Request("http://t/api/x", { headers: { "x-forwarded-for": `${ip}, 10.0.0.1` } });

test("31-й запрос за минуту — RATE_LIMITED, другой IP и следующая минута проходят", async () => {
  const handle = route(z.object({}), async () => ({ ok: true }), { store: memoryStore() });
  for (let i = 0; i < 30; i++) expect((await handle(get())).status).toBe(200);
  const limited = await handle(get());
  expect(limited.status).toBe(429);
  expect(await limited.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  expect((await handle(get("2.2.2.2"))).status).toBe(200);
  vi.advanceTimersByTime(60_000);
  expect((await handle(get())).status).toBe(200);
});

test("AI-лимит — 10 в минуту, отдельно от проверок", async () => {
  const store = memoryStore();
  for (let i = 0; i < 10; i++) await rateLimit(store, "ai", "ip");
  await expect(rateLimit(store, "ai", "ip")).rejects.toMatchObject({ code: "RATE_LIMITED" });
  await expect(rateLimit(store, "check", "ip")).resolves.toBeUndefined();
});

test("bigint уходит десятичной строкой", async () => {
  const handle = route(z.object({}), async () => ({ raw: 18446744073709551615n }), { store: memoryStore() });
  expect(await (await handle(get())).json()).toEqual({ raw: "18446744073709551615" });
});

test("ошибки контракта и непредвиденные", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = (error: Error) => route(z.object({}), async () => Promise.reject(error), { store: memoryStore() });
  const missing = await failing(new ApiFailure("TOKEN_NOT_FOUND", "нет такой монеты"))(get());
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: { code: "TOKEN_NOT_FOUND", message: "нет такой монеты" } });
  const crashed = await failing(new Error("secret url"))(get());
  expect(crashed.status).toBe(503);
  expect(JSON.stringify(await crashed.json())).not.toContain("secret");
  expect(log).toHaveBeenCalledOnce();
});

test("Redis недоступен — маршрут отвечает без лимита, причина в логе", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const broken = () => Promise.reject(new Error("redis down"));
  const handle = route(z.object({}), async () => ({ ok: true }), { store: { get: broken, set: broken, incr: broken } });
  expect((await handle(get())).status).toBe(200);
  expect(log).toHaveBeenCalledOnce();
});
