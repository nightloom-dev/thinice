# Контракт: sui

Поставщик `sui`. Потребители получают `SuiReader` аргументом. SPEC §1.2, §1.3, §13.

~~~ts
interface SuiReader {
  query<T>(document: string, variables?: Record<string, unknown>): Promise<T>;
  /** Одинаковые запросы пачкой через псевдонимы GraphQL; size — сколько в одном запросе. */
  batch<I, T>(items: I[], fragment: (item: I) => string, size: number): Promise<(T | null)[]>;
  simulate(tx: Transaction, o: { sender: string; checksEnabled: boolean }): Promise<Simulation>;
}

interface Simulation {
  ok: boolean;
  error: string | null;      // текст отказа сети, как есть
  checkpoint: number;
  returnValues: Uint8Array[][];   // outputs.returnValues по командам
}
~~~

- Повторы внутри клиента. Окончательный отказ — исключение с кодом `UPSTREAM_UNAVAILABLE`.
- Отказ симуляции — не исключение: `ok: false` и `error`.
- `Transaction` — из `@mysten/sui` 3.2.0, единственной копии (INV-11).
- Документы GraphQL пишет модуль-потребитель, общей схемы запросов нет.
