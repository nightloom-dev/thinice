import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { z } from "zod";
import { memoryStore } from "../../lib/cache.ts";
import { route } from "../../lib/http.ts";
import { sources } from "../arch/files.ts";

// A route handler is created only through route(schema, …) from lib/http.ts, which also validates the input.
const METHOD = /\b(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/;
const VIA_ROUTE = /^export const (GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) = route\(/;

function checked(text: string): boolean {
  const handlers = text.split("\n").filter((line) => line.startsWith("export") && METHOD.test(line));
  return /import \{[^}]*\broute\b[^}]*\} from ["'][./]+lib\/http\.ts["']/.test(text)
    && handlers.length > 0 && handlers.every((line) => VIA_ROUTE.test(line));
}

test("every route validates its input", () => {
  const routes = (existsSync("app/api") ? sources("app/api") : []).filter(([file]) => /\/route\.tsx?$/.test(file));
  expect(routes.filter(([, text]) => !checked(text)).map(([file]) => file)).toEqual([]);
});

test("the rule catches a route without validation", () => {
  const head = 'import { route } from "../../../lib/http.ts";\n';
  expect(checked(`${head}export const GET = route(schema, handler);`)).toBe(true);
  expect(checked(`${head}export async function GET() {}`)).toBe(false);
  expect(checked(`${head}export const GET = route(schema, handler);\nexport const POST = raw;`)).toBe(false);
  expect(checked("export const GET = route(schema, handler);")).toBe(false);
});

const schema = z.object({ amountUsd: z.number().positive() });
const post = (body: string) => new Request("http://t/api/x", { method: "POST", body });

test.each(['{"amountUsd":-1}', '{"amountUsd":"5"}', "{}", "not json"])("invalid input %s is INVALID_INPUT", async (body) => {
  let called = false;
  const handle = route(schema, async () => (called = true), { store: memoryStore() });
  const response = await handle(post(body));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } });
  expect(called).toBe(false);
});

test("GET takes its input from the query and validates it too", async () => {
  const handle = route(z.object({ type: z.string().min(1) }), async ({ type }) => ({ type }), { store: memoryStore() });
  expect(await (await handle(new Request("http://t/api/x?type=a"))).json()).toEqual({ type: "a" });
  expect((await handle(new Request("http://t/api/x"))).status).toBe(400);
});
