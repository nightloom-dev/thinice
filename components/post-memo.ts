// sessionStorage, not the URL: the text is untrusted and long.
import { AI_MAX_CHARS } from '../lib/thresholds.ts';
import type { ParsedInput } from '../src/contracts';

/** The model reads only the beginning. */
export const POST_CUT = `The post is longer than ${AI_MAX_CHARS.toLocaleString('en-US')} characters. Only its beginning was read.`;

export interface Post { claims: ParsedInput['claims']; truncated?: boolean; text?: string }

const key = (coinType: string) => `post:${coinType}`;

// The same URL doesn't remount the token screen, so it learns about a new post here.
type Listener = (coinType: string, amountUsd?: number) => void;
const listeners = new Set<Listener>();

export function onPost(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Without `post` the previous one is removed. */
export function savePost(coinType: string, post?: Post, amountUsd?: number) {
  try {
    if (post) sessionStorage.setItem(key(coinType), JSON.stringify({ claims: post.claims, truncated: post.truncated, text: post.text }));
    else sessionStorage.removeItem(key(coinType));
  } catch {
    // storage is closed or full: the explanation will have no claims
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
