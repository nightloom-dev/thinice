// ADR-0036: лимиты настоящих route.ts. Обработчики подменены пустыми, счётчик и вид лимита — настоящие.
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";

vi.mock("../../lib/http.ts", async (original) => {
  const real = await original<typeof import("../../lib/http.ts")>();
  const { memoryStore } = await import("../../lib/cache.ts");
  const store = memoryStore();
  return {
    ...real,
    route: (_schema: unknown, _handler: unknown, options: object) =>
      real.route(z.any(), async () => ({}), { ...options, store }),
  };
});

beforeAll(() => vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") }));
afterAll(() => vi.useRealTimers());

const call = async (handle: (request: Request) => Promise<Response>, ip: string) =>
  (await handle(new Request("http://t/api/x", { method: "POST", body: "{}", headers: { "x-real-ip": ip } }))).status;

test("20 экранов поста подряд за минуту с одного адреса — без 429", async () => {
  const { POST: resolve } = await import("../../app/api/resolve/route.ts");
  const { GET: token } = await import("../../app/api/token/route.ts");
  const { GET: curve } = await import("../../app/api/curve/route.ts");
  const { GET: clusters } = await import("../../app/api/clusters/route.ts");
  const { POST: explain } = await import("../../app/api/explain/route.ts");
  for (let screen = 0; screen < 20; screen++) {
    for (const handle of [resolve, token, curve, curve, clusters, clusters, explain]) {
      expect(await call(handle, "1.1.1.1")).toBe(200);
    }
  }
});

test("31-й вызов /api/v1/check за минуту — 429", async () => {
  const { POST: check } = await import("../../app/api/v1/check/route.ts");
  for (let i = 0; i < 30; i++) expect(await call(check, "2.2.2.2")).toBe(200);
  expect(await call(check, "2.2.2.2")).toBe(429);
});

test("у запросов экрана свой потолок — 200 в минуту", async () => {
  const { POST: stress } = await import("../../app/api/stress/route.ts");
  const { POST: simulate } = await import("../../app/api/simulate/route.ts");
  const { POST: swap } = await import("../../app/api/swap/route.ts");
  for (let i = 0; i < 200; i++) expect(await call([stress, simulate, swap][i % 3]!, "3.3.3.3")).toBe(200);
  expect(await call(stress, "3.3.3.3")).toBe(429);
});
