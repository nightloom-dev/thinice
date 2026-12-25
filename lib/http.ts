// Общее для маршрутов: вход через zod (INV-17), коды ошибок контракта, лимит на IP, bigint в JSON.
import type { z } from "zod";
import type { ApiError, ErrorCode } from "../src/contracts/common.ts";
import { sharedStore, toJson, type Store } from "./cache.ts";
import { RATE_AI_PER_MIN, RATE_CHECKS_PER_MIN, RATE_SCREEN_PER_MIN } from "./thresholds.ts";

const STATUS: Record<ErrorCode, number> = {
  INVALID_INPUT: 400,
  TOKEN_NOT_FOUND: 404,
  NO_MARKET: 422,
  RATE_LIMITED: 429,
  UPSTREAM_UNAVAILABLE: 503,
};

export class ApiFailure extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// ADR-0036: `check` тратит один запрос экрана, остальные его запросы — `screen`.
type RateKind = "check" | "ai" | "screen";
const LIMIT: Record<RateKind, number> = { check: RATE_CHECKS_PER_MIN, ai: RATE_AI_PER_MIN, screen: RATE_SCREEN_PER_MIN };

export async function rateLimit(store: Store, kind: RateKind, ip: string): Promise<void> {
  // Недоступный Redis не роняет маршрут (ADR-0009): считать нечем — запрос пропускаем.
  const count = await store.incr(`rate:${kind}:${ip}`, 60).catch((error: unknown) => {
    console.error(error);
    return 0;
  });
  if (count > LIMIT[kind]) {
    throw new ApiFailure("RATE_LIMITED", "Too many requests, try again in a minute");
  }
}

const json = (body: unknown, status = 200) =>
  new Response(toJson(body), { status, headers: { "content-type": "application/json" } });

/** Ошибка в кодах контракта. Всё непредвиденное — отказ источника: наружу только код, причина — в лог. */
export function failure(error: unknown): { status: number; body: ApiError } {
  if (!(error instanceof ApiFailure)) console.error(error);
  const { code, message } = error instanceof ApiFailure ? error
    : { code: "UPSTREAM_UNAVAILABLE" as const, message: "Data source is unavailable" };
  return { status: STATUS[code], body: { error: { code, message } } };
}

export function checkInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new ApiFailure("INVALID_INPUT", `${issue?.path.join(".") || "input"}: ${issue?.message}`);
}

async function readInput(request: Request): Promise<unknown> {
  if (request.method === "GET") return Object.fromEntries(new URL(request.url).searchParams);
  try {
    return await request.json();
  } catch {
    throw new ApiFailure("INVALID_INPUT", "Body is not valid JSON");
  }
}

/**
 * Обработчик маршрута: `export const GET = route(schema, handler)`. GET — вход из query, иначе из JSON-тела.
 * `rate` — какой лимит тратит запрос, null — обработчик считает сам; AI внутри тоже отдельно: `rateLimit(store, "ai", ip)`.
 * Обработчик может вернуть готовый Response (MCP) — он уходит как есть.
 */
export function route<S extends z.ZodType>(
  schema: S,
  handler: (input: z.output<S>, context: { store: Store; ip: string; request: Request }) => Promise<unknown>,
  { rate = "check", store }: { rate?: RateKind | null; store?: Store } = {},
): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      const context = {
        request,
        store: store ?? sharedStore(),
        // Оба заголовка на Vercel выставляет платформа, клиент их не подменит.
        ip: request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local",
      };
      if (rate) await rateLimit(context.store, rate, context.ip);
      const result = await handler(checkInput(schema, await readInput(request)), context);
      return result instanceof Response ? result : json(result);
    } catch (error) {
      const { status, body } = failure(error);
      return json(body, status);
    }
  };
}
