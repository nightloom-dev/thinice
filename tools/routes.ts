// ms
const LIMITS = { token: 5_000, curve: 5_000, clusters: 12_000 };
const TIMEOUT_MS = 24_000;

export async function timeRoutes(base: string, coinType: string): Promise<{ ok: boolean; report: string }> {
  const rows = await Promise.all(
    Object.entries(LIMITS).map(async ([route, limit]) => {
      const started = performance.now();
      const took = () => `${((performance.now() - started) / 1000).toFixed(1)} s of ${limit / 1000}`;
      try {
        const url = new URL(`/api/${route}?type=${encodeURIComponent(coinType)}`, base);
        const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        await response.text();
        const problem = !response.ok ? `HTTP ${response.status}` : performance.now() - started > limit ? 'SLOW' : null;
        return { ok: !problem, line: `${route.padEnd(10)}${took()}  ${problem ?? 'ok'}` };
      } catch (error) {
        return { ok: false, line: `${route.padEnd(10)}${took()}  ${String(error)}` };
      }
    }),
  );
  return { ok: rows.every((r) => r.ok), report: rows.map((r) => r.line).join('\n') };
}
