import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** What market sends to the network for the given COINGECKO_API_KEY. */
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

test("without a key: GeckoTerminal", async () => {
  const sent = await request("");
  expect(sent.url.startsWith("https://api.geckoterminal.com/api/v2/networks/")).toBe(true);
  expect(sent.key).toBeNull();
});

test("with a key: CoinGecko onchain, key in the header", async () => {
  const sent = await request("test-key");
  expect(sent.url.startsWith("https://api.coingecko.com/api/v3/onchain/networks/")).toBe(true);
  expect(sent.key).toBe("test-key");
});

test("simultaneous pools from two copies of the module make one request; a failure is shared and does not stick", async () => {
  vi.stubEnv("COINGECKO_API_KEY", "");
  let status = 500;
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ data: [] }, { status }));
  vi.stubGlobal("fetch", fetchMock);
  // Next bundles routes separately, so each may have its own copy of clients.ts.
  const copy = async () => {
    vi.resetModules();
    return (await import("../../app/api/clients.ts")).market;
  };
  const [token, clusters] = [await copy(), await copy()];

  const failed = await Promise.allSettled([token.pools("0x2::sui::SUI"), clusters.pools("0x2::sui::SUI")]);
  expect(failed.map((result) => result.status)).toEqual(["rejected", "rejected"]);
  expect(fetchMock).toHaveBeenCalledTimes(1);

  status = 200;
  await expect(clusters.pools("0x2::sui::SUI")).resolves.toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
