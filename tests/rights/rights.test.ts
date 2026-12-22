// The fixtures are recorded mainnet responses: the readRights requests in order and the answers to them.
import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { claimStatuses } from "../../lib/ai/template.ts";
import { readRights, readSupply } from "../../lib/rights.ts";
import { createSuiReader } from "../../lib/sui.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw GraphQL responses from the fixtures
type Json = Record<string, any>;
interface Recording { coinType: string; exchanges: { request: Json; response: Json }[] }

const recording = (name: string): Recording =>
  JSON.parse(readFileSync(`tests/fixtures/sui/rights/${name}.json`, "utf8"));

/**
 * Returns a recorded response only for a recorded request. patch changes the response to cover cases that have no
 * recording; null means a source failure.
 */
async function read(name: string, patch: (data: Json, query: string) => Json | null = (data) => data) {
  const { coinType, exchanges } = recording(name);
  vi.stubGlobal("fetch", async (_: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    const exchange = exchanges.find((e) => JSON.stringify(e.request) === JSON.stringify(request));
    if (!exchange) throw new Error(`unrecorded request: ${init?.body}`);
    const data = patch(structuredClone(exchange.response.data), request.query);
    return new Response(JSON.stringify(data ? { data } : { errors: [{ message: "boom" }] }));
  });
  return readRights(createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql" }) as never, coinType);
}

const statuses = async (...args: Parameters<typeof read>) => (await read(...args))?.checks.map((c) => c.status);

const isMetadata = (query: string) => query.includes("coinMetadata");
const isTreasury = (query: string) => query.includes("objects(");
const isPublish = (query: string) => query.includes("previousTransaction");
const isCap = (query: string) => query.includes("affectedObject");

afterEach(() => vi.unstubAllGlobals());

test("$LOFI: all three are ok, UpgradeCap held by the creator is a note", async () => {
  const report = await read("lofi");
  expect(report?.checks.map((c) => [c.id, c.status])).toEqual([["mint", "ok"], ["freeze", "ok"], ["upgrade", "ok"]]);
  expect(report?.notes).toEqual(["The creator can still change the code, but not the supply or balances."]);
  expect(report?.creator).toBe("0x6fe47d26b342d668fd11d0d09802c66e1ff2e0538308fecbc37ae842336028ab");
  expect(report?.token).toMatchObject({ symbol: "LOFI", decimals: 9, supply: "1000000000000000000" });
  expect(report?.stamp).toMatchObject({ source: "Sui GraphQL", checkpoint: expect.any(Number) });
});

test("TreasuryCap at a regular address is danger, UpgradeCap with a non-fixed supply is warn", async () => {
  const report = await read("navx-address-cap");
  expect(report?.checks.map((c) => c.status)).toEqual(["danger", "ok", "warn"]);
  expect(report?.notes).toEqual([]);
});

test("USDC: a cap held by an object and the regulated allowlist give warn, the pause from denyCap is named", async () => {
  const report = await read("usdc");
  expect(report?.checks.map((c) => c.status)).toEqual(["warn", "warn", "warn"]);
  expect(report?.checks[1].detail).toContain("can also pause all transfers");
});

test("no data about a global pause: detail says it was not checked", async () => {
  const report = await read("usdc", (data, query) => {
    if (isMetadata(query)) data.coinMetadata.denyCap = null;
    return data;
  });
  expect(report?.checks[1]).toMatchObject({ status: "warn", detail: expect.stringContaining("was not checked") });
});

test("wrapped TreasuryCap and UpgradeCap are unknown", async () => {
  expect(await statuses("vsui-wrapped-cap")).toEqual(["unknown", "ok", "unknown"]);
});

test("a coin that does not exist gives null", async () => {
  expect(await read("missing")).toBeNull();
});

test("a regulated coin outside the allowlist is danger, the global pause is named", async () => {
  const report = await read("lofi", (data, query) => {
    if (isMetadata(query)) Object.assign(data.coinMetadata, { regulatedState: "REGULATED", allowGlobalPause: true });
    return data;
  });
  expect(report?.checks[1]).toMatchObject({ status: "danger", detail: expect.stringContaining("pause all transfers") });
  expect(report?.notes).toEqual([]);   // the "Upgrades" check already covered the supply and there is nothing to add about balances
});

test("an empty regulatedState is unknown", async () => {
  const patched = await statuses("lofi", (data, query) => {
    if (isMetadata(query)) data.coinMetadata.regulatedState = null;
    return data;
  });
  expect(patched).toEqual(["ok", "unknown", "ok"]);
});

test.each([
  ["Immutable", "ok"],
  ["Shared", "warn"],
  ["ConsensusAddressOwner", "danger"],
])("TreasuryCap with owner %s without supplyState: %s", async (owner, status) => {
  const patched = await statuses("navx-address-cap", (data, query) => {
    if (isTreasury(query)) data.objects.nodes[0].owner = { __typename: owner };
    return data;
  });
  expect(patched?.[0]).toBe(status);
});

test.each([
  ["of the creator", "0x6fe47d26b342d668fd11d0d09802c66e1ff2e0538308fecbc37ae842336028ab", "the creator", "The creator"],
  ["of another address", "0x1", "an address", "An address"],
])("UpgradeCap at a ConsensusAddressOwner %s: the holder is named in detail and notes", async (_, address, holder, who) => {
  const patch = (data: Json, query: string) => {
    if (isCap(query)) data.object.owner = { __typename: "ConsensusAddressOwner", address: { address, asObject: null } };
    return data;
  };
  const fixed = await read("lofi", patch);
  expect(fixed?.notes).toEqual([`${who} can still change the code, but not the supply or balances.`]);
  const open = await read("lofi", (data, query) => {
    if (isMetadata(query)) data.coinMetadata.supplyState = null;
    if (isTreasury(query)) data.objects.nodes[0].owner = { __typename: "Shared" };
    return patch(data, query);
  });
  expect(open?.checks[2]).toMatchObject({ status: "warn", detail: `The UpgradeCap is held by ${holder}: the package can be changed` });
});

test("AddressOwner with an object id: an object owns it, warn and not danger", async () => {
  const owner = { __typename: "AddressOwner", address: { address: "0x6", asObject: { address: "0x6" } } };
  const report = await read("navx-address-cap", (data, query) => {
    if (isTreasury(query)) data.objects.nodes[0].owner = owner;
    if (isCap(query)) data.object.owner = owner;
    return data;
  });
  expect(report?.checks.map((c) => c.status)).toEqual(["warn", "ok", "warn"]);
  expect(report?.checks[2].detail).toContain("held by a contract");
});

test.each([
  ["destroyed", true, "ok"],
  ["wrapped", false, "unknown"],
])("UpgradeCap %s", async (_, idDeleted, status) => {
  const patched = await statuses("vsui-wrapped-cap", (data, query) => {
    if (isCap(query)) for (const n of data.transactions.nodes[0].effects.objectChanges.nodes) n.idDeleted = idDeleted;
    return data;
  });
  expect(patched?.[2]).toBe(status);
});

test("a frozen UpgradeCap is ok", async () => {
  const patched = await statuses("navx-address-cap", (data, query) => {
    if (isCap(query)) data.object.owner = { __typename: "Immutable" };
    return data;
  });
  expect(patched?.[2]).toBe("ok");
});

test("the 'cannot be upgraded' claim is compared with the check text: a live UpgradeCap is contradicted, a frozen one is supported", async () => {
  const claim = async (...args: Parameters<typeof read>) => {
    const checks = [...(await read(...args))!.checks, { id: "sellable", status: "ok", title: "", detail: "", source: "" } as const];
    const claims = ["not upgradeable", "Immutable contract", "the code can’t be changed", "mint is renounced"].map((quote) => ({ quote, type: "safety" as const }));
    return claimStatuses({ verdict: {} as never, facts: [], claims, checks }).map(({ status }) => status);
  };
  expect(await claim("lofi")).toEqual(["contradicted", "contradicted", "contradicted", "supported"]);
  expect(await claim("lofi", (data, query) => {
    if (isCap(query)) data.object.owner = { __typename: "Immutable" };
    return data;
  })).toEqual(Array(4).fill("supported"));
});

test("the TreasuryCap search failed: a fixed supply is still ok, otherwise unknown", async () => {
  const fail = (data: Json, query: string) => (isTreasury(query) ? null : data);
  expect(await statuses("lofi", fail)).toEqual(["ok", "ok", "ok"]);
  expect(await statuses("navx-address-cap", fail)).toEqual(["unknown", "ok", "warn"]);
});

test.each([
  ["the publication transaction", isPublish],
  ["UpgradeCap", isCap],
])("a source failure while reading %s is unknown", async (_, broken) => {
  const report = await read("lofi", (data, query) => (broken(query) ? null : data));
  expect(report?.checks.map((c) => c.status)).toEqual(["ok", "ok", "unknown"]);
  expect(report?.checks[2].detail).toContain("data source failed");
  expect(report?.notes).toEqual([]);
});

test("TreasuryCap and the publication are requested without waiting for the metadata", async () => {
  const asked: string[] = [];
  const sui = {
    query: (query: string) => {
      asked.push(query);
      return new Promise(() => {});
    },
  };
  void readRights(sui as never, recording("lofi").coinType);
  expect([isMetadata, isTreasury, isPublish].map((is) => asked.some(is))).toEqual([true, true, true]);
});

test("a metadata failure is UPSTREAM_UNAVAILABLE, not 'no such coin'", async () => {
  await expect(read("lofi", () => null)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
});

test("the UpgradeCap of another package from the same transaction is not used", async () => {
  const patched = await statuses("lofi", (data, query) => {
    if (isPublish(query))
      for (const n of data.object.previousTransaction.effects.objectChanges.nodes) {
        const json = n.outputState?.asMoveObject?.contents?.json;
        if (json?.package) json.package = "0x1";
      }
    return data;
  });
  expect(patched?.[2]).toBe("unknown");
});

/** A regulated coin with an arbitrary type and symbol; the other requests fail, which does not affect freezing. */
async function regulatedFreeze(coinType: string, symbol: string) {
  const { data } = recording("usdc").exchanges[0]!.response;
  const sui = {
    query: async (query: string) => {
      if (!isMetadata(query)) throw new Error("boom");
      return { ...data, coinMetadata: { ...data.coinMetadata, symbol, regulatedState: "REGULATED" } };
    },
  };
  return (await readRights(sui as never, coinType))?.checks[1].status;
}

test.each([
  ["USDY", "0x960b531667636f39e85867775f52f6b1f220a058c4de786905bdf761e06a56bb::usdy::USDY"],
  ["FDUSD", "0xf16e6b723f242ec745dfd7634ad072c42d5c1d9ac9d62a39c381303eaa57693a::fdusd::FDUSD"],
])("%s on the allowlist is warn", async (symbol, coinType) => {
  expect(await regulatedFreeze(coinType, symbol)).toBe("warn");
});

test("a fake with the USDC symbol and another address is danger", async () => {
  expect(await regulatedFreeze("0xbad::usdc::USDC", "USDC")).toBe("danger");
});

const isExtract = (query: string) => query.includes("extract(");

test("the supply of a bridged coin comes from the Supply<T> field of the object that holds TreasuryCap", async () => {
  const report = await read("wormhole-wbtc");
  // GeckoTerminal gives 11748462297102 for this coin: the supply on all networks, not on Sui.
  expect(report?.token).toMatchObject({ symbol: "WBTC", decimals: 8, supply: "1198185449" });
  expect(report?.checks[0].status).toBe("unknown");
});

test("a Supply of another coin and a balance of this one are not taken for the supply", async () => {
  const { coinType } = recording("wormhole-wbtc");
  for (const type of ["0x2::balance::Supply<0x1::coin::COIN>", `0x2::balance::Balance<${coinType}>`]) {
    const report = await read("wormhole-wbtc", (data, query) => {
      if (isExtract(query)) for (const field of Object.values<Json>(data.object.asMoveObject.contents)) if (field) field.type.repr = type;
      return data;
    });
    expect(report?.token.supply).toBeNull();
  }
});

test("source failure during the supply search: readRights returns null, readSupply gives UPSTREAM_UNAVAILABLE", async () => {
  const report = await read("wormhole-wbtc", (data, query) => (isExtract(query) ? null : data));
  expect(report?.token.supply).toBeNull();
  await expect(readSupply(createSuiReader({ url: "https://graphql.mainnet.sui.io/graphql" }), report!.token.coinType))
    .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
});
