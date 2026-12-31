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

// One request per screen spends `check`, its other requests spend `screen`.
type RateKind = "check" | "ai" | "screen";
const LIMIT: Record<RateKind, number> = { check: RATE_CHECKS_PER_MIN, ai: RATE_AI_PER_MIN, screen: RATE_SCREEN_PER_MIN };

export async function rateLimit(store: Store, kind: RateKind, ip: string): Promise<void> {
  // Redis being down must not break the route, so let the request through.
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

/** Only the code goes out, the cause goes to the log. */
export function failure(error: unknown): { status: number; body: ApiError } {
  if (!(error instanceof ApiFailure)) console.error(error);
  const { code, message } = error instanceof ApiFailure ? error
    : { code: "UPSTREAM_UNAVAILABLE" as const, message: "Data source is unavailable" };
  return { status: STATUS[code], body: { error: { code, message } } };
}

/**
 * For an answer that is known in parts: a line of JSON for each of them, and then `{ [name]: the whole answer }` or an
 * error. Without a single part (it was in the cache, or it failed at once) it is the usual answer.
 */
export function inParts<P>(name: string, work: (say: (part: P) => void) => Promise<unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const encoder = new TextEncoder();
    let lines: ReadableStreamDefaultController<Uint8Array> | undefined;
    let left = false;   // the reader has closed the page, or a part comes after a failure: the work goes on for the cache
    const write = (line: unknown) => {
      if (!left) lines?.enqueue(encoder.encode(`${toJson(line)}\n`));
    };
    const end = (line: unknown) => {
      write(line);
      if (!left) lines?.close();
      left = true;
    };
    const say = (part: P) => {
      if (!lines) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) { lines = controller; },
          cancel() { left = true; },
        });
        resolve(new Response(body, { headers: { "content-type": "application/x-ndjson" } }));
      }
      write(part);
    };
    work(say).then(
      (whole) => (lines ? end({ [name]: whole }) : resolve(whole)),
      (error: unknown) => (lines ? end(failure(error).body) : reject(error as Error)),
    );
  });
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

/** rate null: the handler counts by itself. */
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
        // On Vercel the platform sets both headers, a client can't spoof them.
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
