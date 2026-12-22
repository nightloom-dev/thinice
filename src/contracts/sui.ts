// Контракт sui: docs/architecture/contracts/sui.md. Меняет только лид.
import type { Transaction } from "@mysten/sui/transactions";

export interface SuiReader {
  query<T>(document: string, variables?: Record<string, unknown>): Promise<T>;
  /** Одинаковые запросы пачкой через псевдонимы GraphQL; size — сколько в одном запросе. */
  batch<I, T>(items: I[], fragment: (item: I) => string, size: number): Promise<(T | null)[]>;
  simulate(tx: Transaction, o: { sender: string; checksEnabled: boolean }): Promise<Simulation>;
}

export interface Simulation {
  ok: boolean;
  error: string | null;      // текст отказа сети, как есть
  checkpoint: number;
  returnValues: Uint8Array[][];   // outputs.returnValues по командам
}
