import type { CardSnapshot } from "../src/contracts/api.ts";
import { sharedStore, toJson, type Store } from "./cache.ts";
import { CARD_TTL_SEC } from "./thresholds.ts";

/** Throws on a Redis failure: never hand out the id of a card that was not saved. */
export async function saveCard(card: Omit<CardSnapshot, "id" | "createdAt">, store: Store): Promise<string> {
  const id = crypto.randomUUID();
  const snapshot: CardSnapshot = { ...card, id, createdAt: new Date().toISOString() };
  await store.set(`card:${id}`, toJson(snapshot), CARD_TTL_SEC);
  return id;
}

export async function readCard(id: string, store: Store = sharedStore()): Promise<CardSnapshot | null> {
  const raw = await store.get(`card:${id}`);
  return raw === null ? null : (JSON.parse(raw) as CardSnapshot);
}
