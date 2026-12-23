'use client';
// Only in this browser: a write to localStorage may fail, and the UI says so.
import type { Stamp, Status } from '../../src/contracts';
import { stored } from '../stored';

export const RIGHTS = ['sellable', 'mint', 'freeze', 'upgrade'] as const;
/** null: could not be calculated or checked, `why` has the reason. */
export interface Snapshot {
  backUsd: number | null;
  linkedPct: number | null;
  rights: Record<(typeof RIGHTS)[number], Status>;
  stamp: Stamp;
  why?: string;
}
export interface Coin {
  coinType: string;
  symbol: string;
  amountUsd: number;                                   // the amount looked at; bought here: what was paid
  lookedUsd?: number;  // bought here: the amount looked at when it was added to the list
  tokens?: number;  // coins held: then selling them is calculated, not a new purchase
  boughtAt?: string;                                   // the last purchase in this browser
  on: boolean;                                         // in the Watching list; a purchase is remembered without it
  was: Snapshot | null;                                // what to compare with; null: the first check will set it
  now?: Snapshot;
  seen?: Snapshot;                                     // the check whose news was closed
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNumber = (v: unknown) => typeof v === 'number' && v >= 0;      // JSON has no Infinity or NaN
const isTime = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isText = (v: unknown) => typeof v === 'string';
const STATUSES: unknown[] = ['ok', 'warn', 'danger', 'unknown'] satisfies Status[];
const orNone = (v: unknown, is: (v: unknown) => boolean) => v === undefined || is(v);

const isSnapshot = (v: unknown) => isObject(v)
  && [v.backUsd, v.linkedPct].every((sum) => sum === null || isNumber(sum))
  && isObject(v.stamp) && isText(v.stamp.source) && isTime(v.stamp.at) && orNone(v.why, isText)
  && isObject(v.rights) && RIGHTS.every((id) => STATUSES.includes((v.rights as Record<string, unknown>)[id]));
const isCoin = (v: unknown): v is Coin => isObject(v)
  && isText(v.coinType) && isText(v.symbol) && isNumber(v.amountUsd) && typeof v.on === 'boolean'
  && [v.tokens, v.lookedUsd].every((sum) => orNone(sum, isNumber)) && orNone(v.boughtAt, isTime)
  && (v.was === null || isSnapshot(v.was)) && orNone(v.now, isSnapshot) && orNone(v.seen, isSnapshot);

const { read: readCoins, use: useCoins, keep } = stored('watch', isCoin);
export { readCoins, useCoins };
const edit = (coinType: string, change: (coin: Coin) => Coin[]) =>
  keep((coins) => coins.flatMap((coin) => (coin.coinType === coinType ? change(coin) : [coin])));

export const findCoin = (coinType: string) => readCoins().find((coin) => coin.coinType === coinType);
export const put = (coin: Coin) => keep((coins) => [coin, ...coins.filter(({ coinType }) => coinType !== coin.coinType)]);

/** A coin bought here is already known: its baseline is the first check after the purchase, not this snapshot. */
export function watch(fresh: Omit<Coin, 'on'>) {
  const known = findCoin(fresh.coinType);
  return put({ ...(known ?? fresh), ...(known && !known.on && { lookedUsd: fresh.amountUsd }), on: true });
}
export const unwatch = (coinType: string) => edit(coinType, (coin) => (coin.boughtAt ? [{ ...coin, on: false }] : []));
/**
 * A listed coin stays with the amount looked at, but other coins are calculated now, so the baseline is new.
 * Entries before 2026-12-23 have no `lookedUsd`: what was paid stays.
 */
export const forget = (coinType: string) =>
  edit(coinType, ({ symbol, amountUsd, lookedUsd = amountUsd, on }) => (on ? [{ coinType, symbol, amountUsd: lookedUsd, on, was: null }] : []));

/**
 * What was unknown is taken from the other check, otherwise it could never be
 * compared. The amount comes with its own time.
 */
function filled(known: Snapshot, other: Snapshot): Snapshot {
  const rights = { ...known.rights };
  for (const id of RIGHTS) if (rights[id] === 'unknown') rights[id] = other.rights[id];
  const { backUsd, stamp } = known.backUsd === null && other.backUsd !== null ? other : known;
  return { ...known, backUsd, stamp, linkedPct: known.linkedPct ?? other.linkedPct, rights };
}
export const closeNews = (coinType: string) =>
  edit(coinType, (coin) => {
    const known = coin.seen ?? coin.was;
    return [{ ...coin, seen: coin.now && known ? filled(coin.now, known) : undefined }];
  });
/**
 * The purchase moves the price, so the baseline is the first check after it, and an older cached answer is
 * skipped. This compares the browser's clock with the server's.
 */
export const addCheck = (coinType: string, now: Snapshot) => edit(coinType, (coin) => {
  const { was, now: before, seen, boughtAt } = coin;
  if (boughtAt && Date.parse(now.stamp.at) <= Date.parse(boughtAt)) return [coin];
  if (!was) return [{ ...coin, was: now }];
  return [{ ...coin, was: before ? filled(was, before) : was, seen: before && seen && filled(seen, before), now }];
});
