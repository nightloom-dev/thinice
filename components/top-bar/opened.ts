// Reported by the screen: neither the ticker nor the amount on the ruler can be read from the URL.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { stored } from '../stored';

export interface Opened {
  what: string;
  text: string;
  back?: number | string;                                            // missing: not calculated
  coin?: { coinType: string; symbol: string; amountUsd: number };
  own?: boolean;  // the user's own scenario: not kept among the last checks
  always?: boolean;
}

/** An amount that stays this long is a check, not the slider passing by. */
const settledMs = 1_000;
const remembered = 3;

export interface Checked { coinType: string; symbol: string; amountUsd: number; backUsd: number }
const isChecked = (v: unknown): v is Checked => {
  const { coinType, symbol, amountUsd, backUsd } = (v ?? {}) as Record<string, unknown>;
  return [coinType, symbol].every((text) => typeof text === 'string') && [amountUsd, backUsd].every((sum) => typeof sum === 'number' && sum >= 0);
};
export const lately = stored('checked', isChecked);

/** Two at once while the browser draws the next page over the old one: the last one is on the screen. */
let screens: { opened?: Opened }[] = [];
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((notify) => notify());
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

export function useOpened(next: Opened | undefined) {
  const key = JSON.stringify(next);
  const screen = useRef<{ opened?: Opened }>({});
  useEffect(() => {
    const { current } = screen;
    screens.push(current);
    return () => {
      screens = screens.filter((one) => one !== current);
      tell();
    };
  }, []);
  useEffect(() => {
    const opened = screen.current.opened = key ? JSON.parse(key) as Opened : undefined;
    tell();
    const { coin, back, own } = opened ?? {};
    const settled = coin && typeof back === 'number' && !own
      ? setTimeout(() => lately.keep((all) => [{ ...coin, backUsd: back }, ...all.filter(({ coinType }) => coinType !== coin.coinType)].slice(0, remembered)), settledMs)
      : undefined;
    return () => clearTimeout(settled);
  }, [key]);
}
export const useNowOpened = () => useSyncExternalStore(subscribe, () => screens.at(-1)?.opened, () => undefined);
