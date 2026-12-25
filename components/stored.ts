// Список, который живёт только в этом браузере. Хранилище бывает закрыто, полно и испорчено: чужое и сломанное при чтении отбрасываем.
import { useSyncExternalStore } from 'react';

/** `is` проверяет одну запись: формат в браузере бывает старым или чужим. */
export function stored<T>(key: string, is: (item: unknown) => item is T) {
  let last: { raw: string | null; items: T[] } | undefined;   // тот же текст — тот же массив: этого ждёт useSyncExternalStore
  const listeners = new Set<() => void>();

  function read(): T[] {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      // хранилище закрыто: списка нет
    }
    if (last?.raw === raw) return last.items;
    let items: T[] = [];
    try {
      const list: unknown = JSON.parse(raw ?? '[]');
      if (Array.isArray(list)) items = list.filter(is);
    } catch {
      // не JSON: списка нет
    }
    last = { raw, items };
    return items;
  }
  function subscribe(listener: () => void) {
    listeners.add(listener);
    window.addEventListener('storage', listener);                // список поменяли в другой вкладке
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', listener);
    };
  }
  return {
    read,
    /** undefined — ещё не прочитали: на сервере и в первом кадре. */
    use: () => useSyncExternalStore(subscribe, read, () => undefined),
    /** false — браузер не дал записать. */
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
