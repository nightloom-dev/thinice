import type { AggregatorClient } from "@cetusprotocol/aggregator-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mcpHandler, schema } from "../../app/api/mcp/handler.ts";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { RATE_CHECKS_PER_MIN } from "../../lib/thresholds.ts";
import { lofi, market, quoter, sui } from "./fakes.ts";

interface Reply {
  result: {
    tools: { name: string; inputSchema: { required: string[] } }[];
    isError?: boolean;
    content: { text: string }[];
    structuredContent: object;
  };
}

const server = () => {
  const post = route(
    schema,
    mcpHandler({ sui, quoter, market, aggregator: {} as AggregatorClient }, 1_000, () => {}),
    { store: memoryStore(), rate: null },
  );
  return async (method: string, params: object = {}) => {
    const response = await post(new Request("http://t/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    // The SDK answers with a single SSE event.
    const text = await response.text();
    return (JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as Reply).result;
  };
};

const call = (rpc: ReturnType<typeof server>, args: object = {}) =>
  rpc("tools/call", { name: "check_token", arguments: { coinType: lofi.coinType, amountUsd: 1000, ...args } });

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

test("list of tools", async () => {
  const { tools } = await server()("tools/list");
  expect(tools.map((tool) => tool.name)).toEqual(["check_token"]);
  expect(tools[0]!.inputSchema.required).toEqual(["coinType", "amountUsd"]);
});

test("a successful call returns CheckResult", async () => {
  const result = await call(server());
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).toMatchObject({ coinType: lofi.coinType, symbol: "LOFI", amountUsd: 1000 });
  expect(result.structuredContent).toMatchObject({ iceHoldsUsd: 0 }); // sellability is not checked
  expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
});

test.each([{ coinType: "LOFI" }, { amountUsd: 0 }, { amountUsd: "1000" }])("invalid input %o is INVALID_INPUT", async (args) => {
  const result = await call(server(), args);
  expect(result.isError).toBe(true);
  expect(JSON.parse(result.content[0]!.text)).toMatchObject({ error: { code: "INVALID_INPUT" } });
});

test("the check limit gives RATE_LIMITED, the tool list does not use it up", async () => {
  const rpc = server();
  for (let i = 0; i <= RATE_CHECKS_PER_MIN; i++) await rpc("tools/list");
  for (let i = 0; i < RATE_CHECKS_PER_MIN; i++) expect((await call(rpc)).isError).toBeFalsy();
  const result = await call(rpc);
  expect(result.isError).toBe(true);
  expect(JSON.parse(result.content[0]!.text)).toMatchObject({ error: { code: "RATE_LIMITED" } });
});
