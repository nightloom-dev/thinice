'use client';
// Человек тянет или печатает: новость под шапкой ждёт, пока закончит (docs/design/MOTION.md).
import { useSyncExternalStore } from 'react';

/** На ползунке и галочке фокус остаётся и после нажатия: это не ввод. */
const isField = (el: Element | null) => el?.tagName === 'TEXTAREA'
  || (el?.tagName === 'INPUT' && !['range', 'checkbox'].includes((el as HTMLInputElement).type));

let held = false;
function subscribe(notify: () => void) {
  const stop = new AbortController();
  const press = ({ type }: Event) => {
    held = type === 'pointerdown';
    notify();
  };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) document.addEventListener(type, press, { capture: true, signal: stop.signal });
  document.addEventListener('focusin', notify, { signal: stop.signal });
  // Из поля сразу в другое поле — человек ещё не закончил.
  document.addEventListener('focusout', ({ relatedTarget }) => { if (!isField(relatedTarget as Element | null)) notify(); }, { signal: stop.signal });
  return () => {
    stop.abort();
    held = false;
  };
}
/** Зажат указатель или фокус в поле ввода. */
export const useBusy = () => useSyncExternalStore(subscribe, () => held || isField(document.activeElement), () => false);
