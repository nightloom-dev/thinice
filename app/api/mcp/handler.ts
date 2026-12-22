// /api/mcp (ADR-0011): инструмент check_token поверх расчёта /api/v1/check, без клиентов сети — их передаёт route.ts.
import { createMcpHandler, fromJsonSchema, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { toJson, type Store } from "../../../lib/cache.ts";
import { checkInput, failure, rateLimit } from "../../../lib/http.ts";
import type { Deps } from "../full.ts";
import { checkHandler, schema as input } from "../v1/check/handler.ts";

const message = z.looseObject({ jsonrpc: z.literal("2.0") });
/** Конверт JSON-RPC для route(); сам протокол разбирает SDK. */
export const schema = z.union([message, z.array(message)]);

// SDK отдаёт клиенту схему, но не проверяет по ней: иначе вместо INVALID_INPUT придёт его собственный текст.
const advertised = fromJsonSchema(z.toJSONSchema(input, { io: "input" }) as Parameters<typeof fromJsonSchema>[0], {
  getValidator: () => (value: unknown) => ({ valid: true as const, data: value as never, errorMessage: undefined }),
});

export const mcpHandler = (deps: Deps, clustersBudgetMs: number, keep: (search: Promise<unknown>) => void) => {
  const check = checkHandler(deps, clustersBudgetMs, keep);
  return async (body: z.output<typeof schema>, { store, ip, request }: { store: Store; ip: string; request: Request }) => {
    const callTool = async (args: unknown) => {
      try {
        await rateLimit(store, "check", ip); // общий с /api/v1/check; список инструментов лимит не тратит
        const result = await check(checkInput(input, args), { store });
        return { content: [{ type: "text" as const, text: toJson(result) }], structuredContent: { ...result } };
      } catch (error) {
        return { content: [{ type: "text" as const, text: toJson(failure(error).body) }], isError: true };
      }
    };
    const mcp = createMcpHandler(() => {
      const server = new McpServer({ name: "thinice", version: "1.0.0" });
      server.registerTool("check_token", {
        description: "How much of a position in a Sui token you can get back now, and whether the ice holds. Read-only.",
        inputSchema: advertised,
        annotations: { readOnlyHint: true },
      }, callTool);
      return server;
    });
    return mcp.fetch(request, { parsedBody: body });
  };
};
