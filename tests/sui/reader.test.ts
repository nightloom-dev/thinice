import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSuiReader } from "../../lib/sui.ts";

const URL = "https://graphql.mainnet.sui.io/graphql";
const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/sui/${name}.json`, "utf8"));
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const sent = (init?: RequestInit) => JSON.parse(String(init?.body));
const fetchMock = vi.fn<typeof fetch>();

/** Отдаёт записанный ответ, только если клиент послал записанный запрос. */
const replay = (name: string) => async (_: unknown, init?: RequestInit) => {
  const { request, response, status } = fixture(name);
  expect(sent(init)).toEqual(request);
  return reply(response, status);
};

/** Ждёт запрос, прогоняя все паузы и таймауты. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {});
  await vi.runAllTimersAsync();
  return promise;
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const metadata = () => {
  const { request } = fixture("coin-metadata");
  return createSuiReader({ url: URL }).query(request.query, request.variables);
};

test("query отдаёт data записанного ответа mainnet", async () => {
  fetchMock.mockImplementation(replay("coin-metadata"));
  expect(await settle(metadata())).toEqual(fixture("coin-metadata").response.data);
});

test.each([
  ["429", () => Promise.resolve(reply({}, 429))],
  ["500", () => Promise.resolve(reply({}, 500))],
  ["обрыв соединения", () => Promise.reject(new TypeError("fetch failed"))],
  ["обрыв тела ответа", () => Promise.resolve(new Response(new ReadableStream({ start: (c) => c.error(new TypeError("terminated")) })))],
])("повторяет после сбоя: %s", async (_, fail) => {
  fetchMock.mockImplementationOnce(fail).mockImplementation(replay("coin-metadata"));
  expect(await settle(metadata())).toEqual(fixture("coin-metadata").response.data);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("таймаут прерывает запрос и повторяет его", async () => {
  fetchMock
    .mockImplementationOnce((_, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))))
    .mockImplementation(replay("coin-metadata"));
  expect(await settle(metadata())).toEqual(fixture("coin-metadata").response.data);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("после двух повторов с паузами — UPSTREAM_UNAVAILABLE", async () => {
  fetchMock.mockImplementation(async () => reply({}, 500));
  const result = expect(createSuiReader({ url: URL, pauseMs: 100 }).query("{ chainIdentifier }")).rejects.toMatchObject({
    code: "UPSTREAM_UNAVAILABLE",
  });
  await vi.advanceTimersByTimeAsync(99);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(200);
  await result;
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test("ошибка GraphQL не проглочена и не повторяется", async () => {
  fetchMock.mockImplementation(replay("graphql-error"));
  await expect(settle(createSuiReader({ url: URL }).query("{ nope }"))).rejects.toMatchObject({
    code: "UPSTREAM_UNAVAILABLE",
    message: expect.stringContaining('Unknown field "nope"'),
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("batch: пропавший объект — null, порядок как на входе", async () => {
  fetchMock.mockImplementation(replay("batch-objects"));
  const ids = ["0x5", "0xdeadbeef00000000000000000000000000000000000000000000000000000001", "0x6"];
  const objects = await settle(
    createSuiReader({ url: URL }).batch<string, { address: string }>(ids, (a) => `object(address: "${a}") { address version }`, 3),
  );
  expect(objects.map((o) => o?.address.slice(-1) ?? null)).toEqual(["5", null, "6"]);
});

test("batch делит вход на пачки, держит лимит параллельности и порядок", async () => {
  let active = 0;
  let peak = 0;
  const sizes: number[] = [];
  fetchMock.mockImplementation(async (_, init) => {
    const fields = [...sent(init).query.matchAll(/(q\d+): item\((\d+)\)/g)];
    sizes.push(fields.length);
    peak = Math.max(peak, ++active);
    // Поздние пачки отвечают раньше ранних.
    await new Promise((resolve) => setTimeout(resolve, 100 - Number(fields[0]?.[2])));
    active--;
    return reply({ data: Object.fromEntries(fields.map(([, alias, n]) => [alias, Number(n)])) });
  });
  const items = [1, 2, 3, 4, 5, 6, 7];
  const result = await settle(createSuiReader({ url: URL, parallel: 2 }).batch(items, (n) => `item(${n})`, 2));
  expect(result).toEqual(items);
  expect(sizes).toEqual([2, 2, 2, 1]);
  expect(peak).toBe(2);
});

test("batch: пачку длиннее предела ноды делит, порядок тот же, одиночный запрос уходит как есть", async () => {
  const bodies: number[] = [];
  fetchMock.mockImplementation(async (_, init) => {
    const body = String(init?.body);
    bodies.push(body.length);
    const fields = [...JSON.parse(body).query.matchAll(/(q\d+): coin\(n: (\d+)/g)];
    return reply({ data: Object.fromEntries(fields.map(([, alias, n]) => [alias, Number(n)])) });
  });
  const items = Array.from({ length: 10 }, (_, i) => i);
  // Имя монеты в 1300 символов: в 5000 байт входят три, а не десять.
  const coin = (n: number) => `coin(n: ${n}, type: "${"X".repeat(1_300)}")`;
  const reader = createSuiReader({ url: URL });
  expect(await settle(reader.batch(items, coin, 10))).toEqual(items);
  expect(Math.max(...bodies)).toBeLessThanOrEqual(5_000);

  bodies.length = 0;
  await settle(reader.batch([1], () => `coin(n: 1, type: "${"X".repeat(6_000)}")`, 10));
  expect(bodies).toHaveLength(1);
});

test("batch без входа не ходит в сеть", async () => {
  expect(await createSuiReader({ url: URL }).batch([], String, 10)).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
});
