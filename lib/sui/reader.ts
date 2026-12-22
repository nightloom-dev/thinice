// Чтение Sui через GraphQL (ADR-0004): повторы, ограничение параллельности, пачки через алиасы.
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import type { Simulation, SuiReader } from "../../src/contracts/sui.ts";
import { GRAPHQL_BODY_MAX_BYTES, RETRIES_ON_429 } from "../thresholds.ts";

interface Options {
  url: string;
  timeoutMs?: number;
  /** Пауза перед первым повтором; перед следующими растёт линейно. */
  pauseMs?: number;
  /**
   * Сколько запросов идёт к ноде одновременно. SPEC §13 даёт около 100 за 30 с, но 2026-12-22 mainnet ответил
   * без 429 трижды по 128 запросов за 10 с (parallel 8), поэтому счётчика окна и разбора Retry-After нет.
   */
  parallel?: number;
}

const unavailable = (message: string, cause?: unknown) =>
  Object.assign(new Error(message, { cause }), { code: "UPSTREAM_UNAVAILABLE" as const });

// Так начинаются отказы самой сети по транзакции; всё остальное — отказ источника.
const REJECTED = /^(Invalid argument|Insufficient )/;

// С проверками нода сама берёт настоящие монеты газа отправителя: без SUI на газ — отказ, а не фиктивный успех (INV-19).
// Ограничение: если транзакция сама тратит GasCoin, у адреса с 256+ монетами SUI нода откажет.
const SIMULATE = `query ($transaction: JSON!, $checksEnabled: Boolean!) {
  checkpoint { sequenceNumber }
  simulateTransaction(transaction: $transaction, checksEnabled: $checksEnabled, doGasSelection: $checksEnabled) {
    effects { status executionError { message } }
    outputs { returnValues { value { bcs } } }
  }
}`;

interface SimulateData {
  checkpoint: { sequenceNumber: number };
  simulateTransaction: {
    effects: { status: "SUCCESS" | "FAILURE"; executionError: { message: string } | null };
    outputs: { returnValues: { value: { bcs: string } }[] | null }[] | null;
  };
}

export function createSuiReader({ url, timeoutMs = 10_000, pauseMs = 1_000, parallel = 8 }: Options): SuiReader {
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
    /** Длина запроса зависит от имени монеты: пачку, которую нода не примет по байтам, делим пополам. */
    async function ask(chunk: I[]): Promise<(T | null)[]> {
      const document = `{ ${chunk.map((item, i) => `q${i}: ${fragment(item)}`).join(" ")} }`;
      if (chunk.length > 1 && JSON.stringify({ query: document }).length > GRAPHQL_BODY_MAX_BYTES) {
        const half = Math.ceil(chunk.length / 2);
        return (await Promise.all([ask(chunk.slice(0, half)), ask(chunk.slice(half))])).flat();
      }
      const data = await query<Record<string, T | null>>(document);
      return chunk.map((_, i) => data[`q${i}`] ?? null);
    }
    const chunks = Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
    const results = await Promise.all(chunks.map(ask));
    return results.flat();
  }

  /** Байты без монеты газа (её при проверках подбирает нода): объекты разрешаются без проверки владельца, иначе чужие монеты не пройдут. */
  async function bytes(tx: Transaction, sender: string, checksEnabled: boolean): Promise<Uint8Array> {
    const draft = Transaction.from(tx); // транзакцию вызывающего не меняем: её ещё подписывать
    draft.setSender(sender);
    // Цена газа от сборки не зависит: читаем параллельно, чтобы не добавлять круг до ноды (SPEC §9).
    const [kind, { referenceGasPrice }] = await Promise.all([
      draft.build({ client, onlyTransactionKind: true }),
      client.core.getReferenceGasPrice(),
    ]);
    const full = Transaction.fromKind(kind);
    full.setSender(sender);
    full.setGasPrice(referenceGasPrice);
    // Выбор газа требует на балансе весь бюджет: с проверками 0.1 SUI, без них — максимум протокола.
    full.setGasBudget(checksEnabled ? 100_000_000n : 50_000_000_000n);
    full.setGasPayment([]);
    full.setExpiration({ None: true });
    return full.build();
  }

  async function simulate(tx: Transaction, { sender, checksEnabled }: { sender: string; checksEnabled: boolean }): Promise<Simulation> {
    try {
      const transaction = { bcs: { value: toBase64(await bytes(tx, sender, checksEnabled)) } };
      const { checkpoint, simulateTransaction } = await query<SimulateData>(SIMULATE, { transaction, checksEnabled });
      const { effects, outputs } = simulateTransaction;
      const ok = effects.status === "SUCCESS";
      return {
        ok,
        error: ok ? null : (effects.executionError?.message ?? "Transaction failed"),
        checkpoint: checkpoint.sequenceNumber,
        returnValues: (outputs ?? []).map((o) => (o.returnValues ?? []).map((r) => fromBase64(r.value.bcs))),
      };
    } catch (cause) {
      // query кладёт ошибки GraphQL в cause; SDK при сборке бросает только текст.
      const error = cause as Error & { code?: string; cause?: { message?: string }[] };
      const text = error.cause?.[0]?.message ?? error.message;
      if (!REJECTED.test(text)) {
        throw error.code === "UPSTREAM_UNAVAILABLE" ? error : unavailable(`Sui simulation failed: ${text}`, error);
      }
      const { checkpoint } = await query<Pick<SimulateData, "checkpoint">>("{ checkpoint { sequenceNumber } }");
      return { ok: false, error: text, checkpoint: checkpoint.sequenceNumber, returnValues: [] };
    }
  }

  return { query, batch, simulate };
}
