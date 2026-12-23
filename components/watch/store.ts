'use client';
// Монеты этого браузера: за чем следим и что здесь купили (ADR-0031). Сервера за списком нет, хранит localStorage.
// Он бывает закрыт, полон и испорчен: чужое и сломанное при чтении отбрасываем, о неудачной записи говорим словами.
import { useSyncExternalStore } from 'react';
import type { Stamp, Status } from '../../src/contracts';

export const RIGHTS = ['sellable', 'mint', 'freeze', 'upgrade'] as const;
/** Что было у монеты в момент проверки. null — посчитать или проверить не удалось, `why` — почему. */
export interface Snapshot {
  backUsd: number | null;                              // сколько вернётся, если продаёшь первым
  linkedPct: number | null;                            // доля выпуска у связанных кошельков
  rights: Record<(typeof RIGHTS)[number], Status>;
  stamp: Stamp;                                        // чья это сумма и на какое время
  why?: string;
}
export interface Coin {
  coinType: string;
  symbol: string;
  amountUsd: number;                                   // на какую сумму смотрели; купили здесь — сколько заплатили
  lookedUsd?: number;                                  // купили здесь — на какую сумму смотрели, когда ставили в список
  tokens?: number;                                     // монет на руках: тогда считаем их продажу, а не новую покупку
  boughtAt?: string;                                   // последняя покупка в этом браузере
  on: boolean;                                         // в списке Watching; покупку помним и без него
  was: Snapshot | null;                                // с чем сравниваем; null — запишет первая же проверка
  now?: Snapshot;                                      // последняя проверка
  seen?: Snapshot;                                     // проверка, новость о которой закрыли
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNumber = (v: unknown) => typeof v === 'number' && v >= 0;      // Infinity и NaN в JSON не бывает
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

const KEY = 'watch';
let last: { raw: string | null; coins: Coin[] } | undefined;   // тот же текст — тот же массив: этого ждёт useSyncExternalStore

export function readCoins(): Coin[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // хранилище закрыто: списка нет
  }
  if (last?.raw === raw) return last.coins;
  let coins: Coin[] = [];
  try {
    const list: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(list)) coins = list.filter(isCoin);
  } catch {
    // не JSON: списка нет
  }
  last = { raw, coins };
  return coins;
}

const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);                // список поменяли в другой вкладке
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
/** undefined — ещё не прочитали: на сервере и в первом кадре. */
export const useCoins = () => useSyncExternalStore(subscribe, readCoins, () => undefined);

/** false — браузер не дал записать. */
function keep(change: (coins: Coin[]) => Coin[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(change(readCoins())));
  } catch {
    return false;
  }
  listeners.forEach((listener) => listener());
  return true;
}
const edit = (coinType: string, change: (coin: Coin) => Coin[]) =>
  keep((coins) => coins.flatMap((coin) => (coin.coinType === coinType ? change(coin) : [coin])));

export const findCoin = (coinType: string) => readCoins().find((coin) => coin.coinType === coinType);
/** Одна запись на монету, новая — сверху. */
export const put = (coin: Coin) => keep((coins) => [coin, ...coins.filter(({ coinType }) => coinType !== coin.coinType)]);

/** Монету, купленную здесь, уже помним: её «было» — первая проверка после покупки, этот снимок его не заменяет. */
export function watch(fresh: Omit<Coin, 'on'>) {
  const known = findCoin(fresh.coinType);
  return put({ ...(known ?? fresh), ...(known && !known.on && { lookedUsd: fresh.amountUsd }), on: true });
}
export const unwatch = (coinType: string) => edit(coinType, (coin) => (coin.boughtAt ? [{ ...coin, on: false }] : []));
/**
 * Забыли покупку: монета из списка в нём остаётся с суммой, на которую смотрели, но считаем уже не те монеты — точка
 * отсчёта новая. В записях до 23.12.2026 `lookedUsd` нет: остаётся сколько заплатили.
 */
export const forget = (coinType: string) =>
  edit(coinType, ({ symbol, amountUsd, lookedUsd = amountUsd, on }) => (on ? [{ coinType, symbol, amountUsd: lookedUsd, on, was: null }] : []));

/** Чего не знали раньше, берём из другой проверки: иначе сравнить это будет не с чем никогда. Сумма приходит со своим временем. */
function filled(known: Snapshot, other: Snapshot): Snapshot {
  const rights = { ...known.rights };
  for (const id of RIGHTS) if (rights[id] === 'unknown') rights[id] = other.rights[id];
  const { backUsd, stamp } = known.backUsd === null && other.backUsd !== null ? other : known;
  return { ...known, backUsd, stamp, linkedPct: known.linkedPct ?? other.linkedPct, rights };
}
/** Закрыли новость — дальше сравниваем с этой проверкой. Чего она не узнала, остаётся из прежнего сравнения. */
export const closeNews = (coinType: string) =>
  edit(coinType, (coin) => {
    const known = coin.seen ?? coin.was;
    return [{ ...coin, seen: coin.now && known ? filled(coin.now, known) : undefined }];
  });
/**
 * Покупка сама сдвигает цену, поэтому «было» — первая проверка по пулу после неё. Ответ из кэша сервера бывает старше
 * покупки: его пропускаем.
 * ponytail: время покупки — по часам браузера, время пула — по часам сервера. Часы врут — сверять по чекпоинту сделки.
 */
export const addCheck = (coinType: string, now: Snapshot) => edit(coinType, (coin) => {
  const { was, now: before, seen, boughtAt } = coin;
  if (boughtAt && Date.parse(now.stamp.at) <= Date.parse(boughtAt)) return [coin];
  if (!was) return [{ ...coin, was: now }];
  return [{ ...coin, was: before ? filled(was, before) : was, seen: before && seen && filled(seen, before), now }];
});
