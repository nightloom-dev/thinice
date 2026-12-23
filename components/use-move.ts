'use client';
import { useEffect, useRef } from 'react';
import { EXACT_QUOTE_DELAY_MS } from '../lib/thresholds.ts';

/** Движение — сразу и без сети; onSettled — раз, когда значение не менялось EXACT_QUOTE_DELAY_MS (SPEC §6.3). */
export function useMove<T = number>(onAmount: (value: T) => void, onSettled: (value: T) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // За время паузы экран мог перерисоваться (пришли кластеры) — зовём свежий обработчик.
  const settled = useRef(onSettled);
  useEffect(() => { settled.current = onSettled; });
  useEffect(() => () => clearTimeout(timer.current), []);
  return (value: T) => {
    onAmount(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => settled.current(value), EXACT_QUOTE_DELAY_MS);
  };
}
