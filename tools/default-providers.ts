// Quoter всегда исключает CETUS_TIDE (contracts/market.md), а эталон снят с настройками роутера по умолчанию:
// на время такого замера убираем список providers из запроса. Наборы идут по очереди, не параллельно.
export async function withDefaultProviders<T>(run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  let removed = 0;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.pathname.endsWith('/find_routes') || !url.searchParams.has('providers')) return original(input, init);
    url.searchParams.delete('providers');
    removed++;
    return original(url, init);
  };
  try {
    const result = await run();
    // SDK сменил путь или метод: без этой проверки замер молча идёт без CETUS_TIDE.
    if (!removed) throw new Error('перехват не сработал: ни в одном запросе find_routes не было providers');
    return result;
  } finally {
    globalThis.fetch = original;
  }
}
