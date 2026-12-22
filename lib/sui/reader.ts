// Чтение Sui через GraphQL (ADR-0004): повторы, ограничение параллельности, пачки через алиасы.
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import type { SuiReader } from "../../src/contracts/sui.ts";
import { RETRIES_ON_429 } from "../thresholds.ts";

interface Options {
  url: string;
  timeoutMs?: number;
  /** Пауза перед первым повтором; перед следующими растёт линейно. */
  pauseMs?: number;
  /**
   * Сколько запросов идёт к ноде одновременно. SPEC §13 даёт около 100 за 30 с, но 2026-12-22 mainnet ответил
   * без 429 на 250 запросов за 13 с (parallel 4), поэтому счётчика окна и разбора Retry-After нет.
   */
  parallel?: number;
}

const unavailable = (message: string, cause?: unknown) =>
  Object.assign(new Error(message, { cause }), { code: "UPSTREAM_UNAVAILABLE" as const });

// simulate добавляет следующая задача, поэтому пока не весь SuiReader.
export function createSuiReader({ url, timeoutMs = 10_000, pauseMs = 1_000, parallel = 4 }: Options): Pick<SuiReader, "query" | "batch"> {
  let free = parallel;
  const waiting: (() => void)[] = [];

  async function attempt(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error(`no response in ${timeoutMs} ms`)), timeoutMs);
    try {
      const res = await fetch(input, { ...init, signal: abort.signal });
      // Тело читаем здесь: обрыв и таймаут посреди ответа тоже повторяются.
      const body = await res.text();
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return new Response(body, res);
    } finally {
      clearTimeout(timer);
    }
  }

  // Повторы живут в fetch клиента: их получат все запросы SuiGraphQLClient.
  async function send(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      for (let retry = 0; ; retry++) {
        try {
          return await attempt(input, init);
        } catch (cause) {
          if (retry >= RETRIES_ON_429) throw unavailable(`Sui GraphQL is unavailable: ${String(cause)}`, cause);
          await new Promise((resolve) => setTimeout(resolve, pauseMs * (retry + 1)));
        }
      }
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  }

  const client = new SuiGraphQLClient({ url, network: "mainnet", fetch: send });

  async function query<T>(document: string, variables?: Record<string, unknown>): Promise<T> {
    const { data, errors } = await client.query<T>({ query: document, variables }).catch((cause: unknown) => {
      throw unavailable(`Sui GraphQL request failed: ${String(cause)}`, cause);
    });
    if (errors?.length || !data) {
      throw unavailable(`Sui GraphQL error: ${errors?.map((e) => e.message).join("; ") ?? "no data"}`, errors);
    }
    return data;
  }

  async function batch<I, T>(items: I[], fragment: (item: I) => string, size: number): Promise<(T | null)[]> {
    const chunks = Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
    const results = await Promise.all(
      chunks.map(async (chunk) => {
        const data = await query<Record<string, T | null>>(`{ ${chunk.map((item, i) => `q${i}: ${fragment(item)}`).join(" ")} }`);
        return chunk.map((_, i) => data[`q${i}`] ?? null);
      }),
    );
    return results.flat();
  }

  return { query, batch };
}
