import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Что уходит в сеть из market при данном значении COINGECKO_API_KEY. */
async function request(key: string) {
  vi.resetModules();
  vi.stubEnv("COINGECKO_API_KEY", key);
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ data: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const { market } = await import("../../app/api/clients.ts");
  await market.pools("0x2::sui::SUI");
  const [url, init] = fetchMock.mock.calls[0]!;
  return { url: String(url), key: new Headers(init!.headers).get("x-cg-demo-api-key") };
}

test("без ключа — GeckoTerminal", async () => {
  const sent = await request("");
  expect(sent.url.startsWith("https://api.geckoterminal.com/api/v2/networks/")).toBe(true);
  expect(sent.key).toBeNull();
});

test("с ключом — CoinGecko onchain, ключ заголовком", async () => {
  const sent = await request("test-key");
  expect(sent.url.startsWith("https://api.coingecko.com/api/v3/onchain/networks/")).toBe(true);
  expect(sent.key).toBe("test-key");
});
