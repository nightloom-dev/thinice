// Снимок карточки (SPEC §11.3, ADR-0009): ключ `card:<id>`, 90 дней. Пишется один раз под случайным id.
import type { CardSnapshot } from "../src/contracts/api.ts";
import { sharedStore, toJson, type Store } from "./cache.ts";
import { CARD_TTL_SEC } from "./thresholds.ts";

/** Отказ Redis не глотаем: id несохранённой карточки выдавать нельзя. */
export async function saveCard(card: Omit<CardSnapshot, "id" | "createdAt">, store: Store): Promise<string> {
  const id = crypto.randomUUID();
  const snapshot: CardSnapshot = { ...card, id, createdAt: new Date().toISOString() };
  await store.set(`card:${id}`, toJson(snapshot), CARD_TTL_SEC);
  return id;
}

/** null — карточки нет или срок вышел. Отказ хранилища — исключение, а не «нет карточки». */
export async function readCard(id: string, store: Store = sharedStore()): Promise<CardSnapshot | null> {
  const raw = await store.get(`card:${id}`);
  return raw === null ? null : (JSON.parse(raw) as CardSnapshot);
}
