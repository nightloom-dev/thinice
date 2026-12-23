'use client';
import { useEffect, useRef } from 'react';
import { EXACT_QUOTE_DELAY_MS } from '../lib/thresholds.ts';

/** onSettled fires once the value has not changed for EXACT_QUOTE_DELAY_MS. */
export function useMove<T = number>(onAmount: (value: T) => void, onSettled: (value: T) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The screen may have rendered again during the pause.
  const settled = useRef(onSettled);
  useEffect(() => { settled.current = onSettled; });
  useEffect(() => () => clearTimeout(timer.current), []);
  return (value: T) => {
    onAmount(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => settled.current(value), EXACT_QUOTE_DELAY_MS);
  };
}
