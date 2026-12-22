// Общее для маршрутов: вход через zod (INV-17), коды ошибок контракта, лимит на IP, bigint в JSON.
import type { z } from "zod";
import type { ApiError, ErrorCode } from "../src/contracts/common.ts";
import { sharedStore, toJson, type Store } from "./cache.ts";
import { RATE_AI_PER_MIN, RATE_CHECKS_PER_MIN } from "./thresholds.ts";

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

type RateKind = "check" | "ai";

export async function rateLimit(store: Store, kind: RateKind, ip: string): Promise<void> {
  // Недоступный Redis не роняет маршрут (ADR-0009): считать нечем — запрос пропускаем.
  const count = await store.incr(`rate:${kind}:${ip}`, 60).catch((error: unknown) => {
    console.error(error);
    return 0;
  });
  if (count > (kind === "ai" ? RATE_AI_PER_MIN : RATE_CHECKS_PER_MIN)) {
    throw new ApiFailure("RATE_LIMITED", "Too many requests, try again in a minute");
  }
}

const json = (body: unknown, status = 200) =>
  new Response(toJson(body), { status, headers: { "content-type": "application/json" } });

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
 * `rate` — какой лимит тратит запрос; AI внутри обработчика считается отдельно: `rateLimit(store, "ai", ip)`.
 */
export function route<S extends z.ZodType>(
  schema: S,
  handler: (input: z.output<S>, context: { store: Store; ip: string }) => Promise<unknown>,
  { rate = "check", store }: { rate?: RateKind; store?: Store } = {},
): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      const context = {
        store: store ?? sharedStore(),
        // Оба заголовка на Vercel выставляет платформа, клиент их не подменит.
        ip: request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local",
      };
      await rateLimit(context.store, rate, context.ip);
      const parsed = schema.safeParse(await readInput(request));
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new ApiFailure("INVALID_INPUT", `${issue?.path.join(".") || "input"}: ${issue?.message}`);
      }
      return json(await handler(parsed.data, context));
    } catch (error) {
      // Всё непредвиденное — отказ источника: наружу только код контракта, причина — в лог.
      if (!(error instanceof ApiFailure)) console.error(error);
      const { code, message } = error instanceof ApiFailure ? error
        : { code: "UPSTREAM_UNAVAILABLE" as const, message: "Data source is unavailable" };
      return json({ error: { code, message } } satisfies ApiError, STATUS[code]);
    }
  };
}
