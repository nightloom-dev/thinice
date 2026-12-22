import { SuiGraphQLClient } from "@mysten/sui/graphql";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import type { Simulation, SuiReader } from "../../src/contracts/sui.ts";
import { GRAPHQL_BODY_MAX_BYTES, RETRIES_ON_429 } from "../thresholds.ts";

interface Options {
  url: string;
  timeoutMs?: number;
  pauseMs?: number;
  /**
   * The documented limit is about 100 per 30 s, but mainnet took 128 in 10 s without a 429 (parallel 8,
   * 2026-12-22), so requests are not counted per window.
   */
  parallel?: number;
}

const unavailable = (message: string, cause?: unknown) =>
  Object.assign(new Error(message, { cause }), { code: "UPSTREAM_UNAVAILABLE" as const });

// The network rejecting a transaction starts like this; anything else is a source failure.
const REJECTED = /^(Invalid argument|Insufficient )/;

// With checks on, the node picks the sender's real gas coins: no SUI for gas is a rejection, not a false
// success. A transaction that spends GasCoin is rejected for an address with 256+ SUI coins.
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
      // Read the body here so that a drop in the middle of it is retried too.
      const body = await res.text();
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return new Response(body, res);
    } finally {
      clearTimeout(timer);
    }
  }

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

  /** onlyTransactionKind resolves objects without an ownership check, otherwise other people's coins would fail. */
  async function bytes(tx: Transaction, sender: string, checksEnabled: boolean): Promise<Uint8Array> {
    const draft = Transaction.from(tx); // the caller still has to sign theirs
    draft.setSender(sender);
    const [kind, { referenceGasPrice }] = await Promise.all([
      draft.build({ client, onlyTransactionKind: true }),
      client.core.getReferenceGasPrice(),
    ]);
    const full = Transaction.fromKind(kind);
    full.setSender(sender);
    full.setGasPrice(referenceGasPrice);
    // The sender must hold the whole budget: 0.1 SUI with checks, the protocol maximum without.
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
      // query puts GraphQL errors into cause; the SDK throws only a text while building.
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
