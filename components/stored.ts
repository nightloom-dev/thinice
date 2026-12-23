// Storage may be closed, full or damaged: foreign and broken entries are skipped.
import { useSyncExternalStore } from 'react';

export function stored<T>(key: string, is: (item: unknown) => item is T) {
  let last: { raw: string | null; items: T[] } | undefined;   // same text, same array: useSyncExternalStore needs this
  const listeners = new Set<() => void>();

  function read(): T[] {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      // storage is closed: no list
    }
    if (last?.raw === raw) return last.items;
    let items: T[] = [];
    try {
      const list: unknown = JSON.parse(raw ?? '[]');
      if (Array.isArray(list)) items = list.filter(is);
    } catch {
      // not JSON: no list
    }
    last = { raw, items };
    return items;
  }
  function subscribe(listener: () => void) {
    listeners.add(listener);
    window.addEventListener('storage', listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', listener);
    };
  }
  return {
    read,
    /** undefined: not read yet, on the server and in the first frame. */
    use: () => useSyncExternalStore(subscribe, read, () => undefined),
    /** false: the browser refused to write. */
    keep(change: (items: T[]) => T[]): boolean {
      try {
        localStorage.setItem(key, JSON.stringify(change(read())));
      } catch {
        return false;
      }
      listeners.forEach((listener) => listener());
      return true;
    },
  };
}
