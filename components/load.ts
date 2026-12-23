// Never throws: the answer or an error of the contract.
import { RATE_CHECKS_PER_MIN } from '../lib/thresholds.ts';
import type { ApiError, ClusterReport, CurveResponse, TokenResponse } from '../src/contracts';

/** missing both: still loading */
export interface Remote<T> { data?: T; error?: ApiError['error'] }

const minute = 60_000;
let sent: number[] = [];   // the tab's requests of the last minute: the server counts all of them together
const recent = () => (sent = sent.filter((at) => at > Date.now() - minute));

export async function room(requests: number) {
  while (recent().length + requests > RATE_CHECKS_PER_MIN) {
    const wait = sent[0]! + minute - Date.now();
    await new Promise((done) => setTimeout(done, wait));
  }
}

export async function load<T>(url: string, body?: unknown, request: typeof fetch = fetch): Promise<Remote<T>> {
  recent().push(Date.now());
  try {
    const response = await request(url, body === undefined ? undefined
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json: unknown = await response.json();
    if (response.ok) return { data: json as T };
    const { error } = json as ApiError;
    if (error) return { error };
  } catch {
    // no network or not JSON: the same answer as for a body without { error }
  }
  return { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The server did not answer. Try again.' } };
}

/**
 * One retry: unknown often comes from the GeckoTerminal limit, and after
 * /api/token the pools are in the server's cache.
 */
export async function loadClusters(
  url: string, token: Promise<Remote<TokenResponse>>, request: typeof fetch = fetch,
): Promise<Remote<ClusterReport>> {
  const first = await load<ClusterReport>(url, undefined, request);
  if (first.data && first.data.check.status !== 'unknown') return first;
  if (!(await token).data) return first;
  const second = await load<ClusterReport>(url, undefined, request);
  // a failed retry must not erase an unknown report: it may have groups and largestHolder
  return second.error && first.data ? first : second;
}

export function askReports(coinType: string, request: typeof fetch = fetch) {
  const query = `?type=${encodeURIComponent(coinType)}`;
  const token = load<TokenResponse>(`/api/token${query}`, undefined, request);
  const curve = load<CurveResponse>(`/api/curve${query}`, undefined, request);
  const clusters = loadClusters(`/api/clusters${query}`, token, request);
  const all = Promise.all([token, curve, clusters]).then(([token, curve, clusters]) => ({ token, curve, clusters }));
  return { token, curve, clusters, all };
}
