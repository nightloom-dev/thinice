// Запрос к своему маршруту: ответ или ошибка контракта, без исключений наружу.
import { RATE_CHECKS_PER_MIN } from '../lib/thresholds.ts';
import type { ApiError, ClusterReport, CurveResponse, TokenResponse } from '../src/contracts';

/** Ответ маршрута: пусто — ещё грузится. */
export interface Remote<T> { data?: T; error?: ApiError['error'] }

const minute = 60_000;
let sent: number[] = [];   // когда ушли запросы вкладки за последнюю минуту: сервер считает их все вместе
const recent = () => (sent = sent.filter((at) => at > Date.now() - minute));

/** Ждёт, пока до минутного предела сервера останется место на столько запросов. */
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
    // сеть или не JSON — ниже тот же ответ, что и на тело без { error }
  }
  return { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The server did not answer. Try again.' } };
}

/**
 * /api/clusters с одним повтором. Unknown или отказ бывают из-за лимита GeckoTerminal, а после /api/token пулы
 * уже в кэше сервера. До ответа повтора отдавать нечего: на экране загрузка.
 */
export async function loadClusters(
  url: string, token: Promise<Remote<TokenResponse>>, request: typeof fetch = fetch,
): Promise<Remote<ClusterReport>> {
  const first = await load<ClusterReport>(url, undefined, request);
  if (first.data && first.data.check.status !== 'unknown') return first;
  if (!(await token).data) return first;
  const second = await load<ClusterReport>(url, undefined, request);
  // ошибка повтора не затирает отчёт unknown: в нём могут быть группы и largestHolder
  return second.error && first.data ? first : second;
}

/** Три отчёта о монете сразу: каждый показывают по мере прихода, `all` — когда ответили все. */
export function askReports(coinType: string, request: typeof fetch = fetch) {
  const query = `?type=${encodeURIComponent(coinType)}`;
  const token = load<TokenResponse>(`/api/token${query}`, undefined, request);
  const curve = load<CurveResponse>(`/api/curve${query}`, undefined, request);
  const clusters = loadClusters(`/api/clusters${query}`, token, request);
  const all = Promise.all([token, curve, clusters]).then(([token, curve, clusters]) => ({ token, curve, clusters }));
  return { token, curve, clusters, all };
}
