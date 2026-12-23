'use client';
// News waits until the user finishes dragging or typing.
import { useSyncExternalStore } from 'react';

/** A slider and a checkbox keep the focus after a press: that is not typing. */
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
  document.addEventListener('focusout', ({ relatedTarget }) => { if (!isField(relatedTarget as Element | null)) notify(); }, { signal: stop.signal });
  return () => {
    stop.abort();
    held = false;
  };
}
export const useBusy = () => useSyncExternalStore(subscribe, () => held || isField(document.activeElement), () => false);
