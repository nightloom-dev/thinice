// Запрос к своему маршруту: ответ или ошибка контракта, без исключений наружу.
import type { ApiError } from '../src/contracts';

/** Ответ маршрута: пусто — ещё грузится. */
export interface Remote<T> { data?: T; error?: ApiError['error'] }

export async function load<T>(url: string, body?: unknown, request: typeof fetch = fetch): Promise<Remote<T>> {
  try {
    const response = await request(url, body === undefined ? undefined
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json: unknown = await response.json();
    return response.ok ? { data: json as T } : { error: (json as ApiError).error };
  } catch {
    return { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The server did not answer. Try again.' } };
  }
}
