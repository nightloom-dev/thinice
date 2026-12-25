// Что открыто на экране и что проверяли последним. Экран говорит об этом сам: ни тикера, ни суммы на линейке по адресу не узнать.
import { useEffect, useSyncExternalStore } from 'react';
import { stored } from '../stored';

export interface Opened {
  what: string;                                                      // «Buying», «Wallet»: чем это приходится человеку
  text: string;                                                      // как это назвали бы в поле: «LOFI for $2,000»
  back?: number | string;                                            // сколько вернётся; словами — предел, «under $12»; нет — не посчитано
  coin?: { coinType: string; symbol: string; amountUsd: number };    // сумму меняют прямо в поле
  own?: boolean;                                                     // сумма за свой сценарий: в последние проверки не идёт
  always?: boolean;                                                  // видно и наверху страницы: чужой кошелёк, «не нашли»
}

/** Сумма, на которой остановились дольше этого, — проверка, а не путь ползунка. */
const settledMs = 1_000;
const remembered = 3;

export interface Checked { coinType: string; symbol: string; amountUsd: number; backUsd: number }
const isChecked = (v: unknown): v is Checked => {
  const { coinType, symbol, amountUsd, backUsd } = (v ?? {}) as Record<string, unknown>;
  return [coinType, symbol].every((text) => typeof text === 'string') && [amountUsd, backUsd].every((sum) => typeof sum === 'number' && sum >= 0);
};
/** Последние проверки в этом браузере, свежая — первой, одна на монету. */
export const lately = stored('checked', isChecked);

let now: Opened | undefined;
const listeners = new Set<() => void>();
function tell(next: Opened | undefined) {
  now = next;
  listeners.forEach((notify) => notify());
}
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

/** Экран называет себя верхней панели. Ушёл — забыли. */
export function useOpened(next: Opened | undefined) {
  const key = JSON.stringify(next);
  useEffect(() => {
    const opened = key ? JSON.parse(key) as Opened : undefined;
    tell(opened);
    const { coin, back, own } = opened ?? {};
    const settled = coin && typeof back === 'number' && !own
      ? setTimeout(() => lately.keep((all) => [{ ...coin, backUsd: back }, ...all.filter(({ coinType }) => coinType !== coin.coinType)].slice(0, remembered)), settledMs)
      : undefined;
    return () => {
      clearTimeout(settled);
      tell(undefined);
    };
  }, [key]);
}
export const useNowOpened = () => useSyncExternalStore(subscribe, () => now, () => undefined);
