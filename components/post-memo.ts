// Обещания из поста: с главной на экран токена их несёт sessionStorage, не URL (ADR-0016) — текст недоверенный и длинный.
import type { ParsedInput } from '../src/contracts';

export interface Post { claims: ParsedInput['claims']; truncated?: boolean }

const key = (coinType: string) => `post:${coinType}`;

/** Без `post` прежняя запись стирается: монету выбрали уже не из поста. */
export function savePost(coinType: string, post?: Post) {
  try {
    if (post) sessionStorage.setItem(key(coinType), JSON.stringify({ claims: post.claims, truncated: post.truncated }));
    else sessionStorage.removeItem(key(coinType));
  } catch {
    // хранилище закрыто или полно — объяснение будет без обещаний
  }
}

export function readPost(coinType: string): Post | undefined {
  try {
    const post = JSON.parse(sessionStorage.getItem(key(coinType)) ?? 'null') as Post | null;
    return post && Array.isArray(post.claims) ? post : undefined;
  } catch {
    return undefined;
  }
}
