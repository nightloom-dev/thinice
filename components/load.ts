// Never throws: the answer or an error of the contract.
import { RATE_CHECKS_PER_MIN } from '../lib/thresholds.ts';
import type { ApiError, ClusterReport, CurveResponse, TokenResponse } from '../src/contracts';

/** missing both: still loading */
export interface Remote<T> { data?: T; error?: ApiError['error'] }

/** app/ahead.ts sends the same requests from the HTML: one different letter, and each of them leaves twice. */
export const reportUrls = (coinType: string) => {
  const query = `?type=${encodeURIComponent(coinType)}`;
  return { token: `/api/token${query}`, curve: `/api/curve${query}`, clusters: `/api/clusters${query}` };
};
export const walletUrl = (address: string) => `/api/wallet?address=${encodeURIComponent(address)}&live=1`;
export const tradeUrl = (digest: string) => `/api/trade?digest=${encodeURIComponent(digest)}`;

const minute = 60_000;
let sent: number[] = [];   // the tab's requests of the last minute: the server counts all of them together
const recent = () => (sent = sent.filter((at) => at > Date.now() - minute));

export async function room(requests: number) {
  while (recent().length + requests > RATE_CHECKS_PER_MIN) {
    const wait = sent[0]! + minute - Date.now();
    await new Promise((done) => setTimeout(done, wait));
  }
}

/** read: for an answer that is not one piece of JSON. */
export async function load<T>(
  url: string, body?: unknown, request: typeof fetch = fetch, read: (response: Response) => Promise<unknown> = (response) => response.json(),
): Promise<Remote<T>> {
  recent().push(Date.now());
  try {
    const response = await request(url, body === undefined ? undefined
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = await read(response);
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
  const urls = reportUrls(coinType);
  const token = load<TokenResponse>(urls.token, undefined, request);
  const curve = load<CurveResponse>(urls.curve, undefined, request);
  const clusters = loadClusters(urls.clusters, token, request);
  const all = Promise.all([token, curve, clusters]).then(([token, curve, clusters]) => ({ token, curve, clusters }));
  return { token, curve, clusters, all };
}
