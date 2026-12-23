// Пост и его обещания: с главной на экран токена их несёт sessionStorage, не URL (ADR-0016) — текст недоверенный и длинный.
import { AI_MAX_CHARS } from '../lib/thresholds.ts';
import type { ParsedInput } from '../src/contracts';

/** Строка об обрезанном посте: AI читает только начало. */
export const POST_CUT = `The post is longer than ${AI_MAX_CHARS.toLocaleString('en-US')} characters. Only its beginning was read.`;

export interface Post { claims: ParsedInput['claims']; truncated?: boolean; text?: string }

const key = (coinType: string) => `post:${coinType}`;

// Тот же URL экран токена не пересоздаёт: о новой записи он узнаёт отсюда.
type Listener = (coinType: string, amountUsd?: number) => void;
const listeners = new Set<Listener>();

/** Возвращает отписку. */
export function onPost(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Без `post` прежняя запись стирается: монету выбрали уже не из поста. `amountUsd` — сумма, с которой открывают экран. */
export function savePost(coinType: string, post?: Post, amountUsd?: number) {
  try {
    if (post) sessionStorage.setItem(key(coinType), JSON.stringify({ claims: post.claims, truncated: post.truncated, text: post.text }));
    else sessionStorage.removeItem(key(coinType));
  } catch {
    // хранилище закрыто или полно — объяснение будет без обещаний
  }
  listeners.forEach((listener) => listener(coinType, amountUsd));
}

export function readPost(coinType: string): Post | undefined {
  try {
    const post = JSON.parse(sessionStorage.getItem(key(coinType)) ?? 'null') as Post | null;
    return post && Array.isArray(post.claims) ? post : undefined;
  } catch {
    return undefined;
  }
}
