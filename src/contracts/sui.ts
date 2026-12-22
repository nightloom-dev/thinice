import type { Transaction } from "@mysten/sui/transactions";

export interface SuiReader {
  query<T>(document: string, variables?: Record<string, unknown>): Promise<T>;
  /** Packs identical queries into one request through GraphQL aliases; size is the number per request. */
  batch<I, T>(items: I[], fragment: (item: I) => string, size: number): Promise<(T | null)[]>;
  simulate(tx: Transaction, o: { sender: string; checksEnabled: boolean }): Promise<Simulation>;
}

export interface Simulation {
  ok: boolean;
  error: string | null;      // the network's message, verbatim
  checkpoint: number;
  returnValues: Uint8Array[][];   // outputs.returnValues by command
}
