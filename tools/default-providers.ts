// The reference was taken with the router's defaults, but the Quoter always excludes CETUS_TIDE. Not safe to
// run in parallel: it replaces the global fetch.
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
    // Without this check a changed SDK path or method would silently measure without CETUS_TIDE.
    if (!removed) throw new Error('interception failed: no find_routes request had providers');
    return result;
  } finally {
    globalThis.fetch = original;
  }
}
