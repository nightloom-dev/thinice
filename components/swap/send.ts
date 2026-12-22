// Своп из браузера (SPEC §7.2): сборка через /api/swap, подпись кошельком, отправка (A-14).
import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import type { ApiError, SwapInput, SwapResult } from '../../src/contracts';
import { QUOTE_STALE_MS } from '../../lib/thresholds';

export type Quote = Extract<SwapResult, { ok: true }>;

export type SwapState =
  | { status: 'building' }
  | { status: 'error'; reason: string }                  // /api/swap не ответил
  | { status: 'refused'; reason: string }                // buildSwap отказал, причина — в reason
  | { status: 'ready'; quote: Quote; refreshed?: boolean }
  | { status: 'signing'; quote: Quote }
  | { status: 'sent'; digest: string }
  | { status: 'failed'; reason: string; digest?: string } // точно не прошёл: отказ кошелька или сети
  | { status: 'unknown'; reason: string; digest: string }; // отправка оборвалась: транзакция могла уйти в сеть

export interface Signer {
  sign(tx: string): Promise<{ bytes: string; signature: string }>;
  execute(bytes: string, signature: string): Promise<{ digest: string; error: string | null }>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Вход, на котором блок свопа заморожен: пока идёт подпись и пока показан исход, новая сумма, кривая
 * или кошелёк не должны размонтировать блок — иначе пропадёт digest и появится кнопка повторной покупки.
 */
export function frozenInput(state: SwapState, input: SwapInput): SwapInput | null {
  const frozen = ['signing', 'sent', 'failed', 'unknown'].includes(state.status);
  return frozen ? input : null;
}

export async function build(input: SwapInput, request: typeof fetch = fetch): Promise<SwapState> {
  try {
    const response = await request('/api/swap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    const body: unknown = await response.json();
    if (!response.ok) return { status: 'error', reason: (body as ApiError).error.message };
    const result = body as SwapResult;
    return result.ok ? { status: 'ready', quote: result } : { status: 'refused', reason: result.reason };
  } catch {
    return { status: 'error', reason: 'The server did not answer. Try again.' };
  }
}

/** Котировка старше 15 с не подписывается: пересобираем и показываем новые числа (ещё одно нажатие). */
export async function signAndSend(
  quote: Quote, input: SwapInput, signer: Signer, request: typeof fetch = fetch,
): Promise<SwapState> {
  if (Date.now() - Date.parse(quote.quotedAt) > QUOTE_STALE_MS) {
    const next = await build(input, request);
    return next.status === 'ready' ? { ...next, refreshed: true } : next;
  }
  let signed: { bytes: string; signature: string };
  let digest: string;
  try {
    signed = await signer.sign(quote.tx);
    digest = TransactionDataBuilder.getDigestFromBytes(fromBase64(signed.bytes)); // до отправки
  } catch (error) {
    return { status: 'failed', reason: message(error) }; // ничего не отправлено
  }
  try {
    const { error } = await signer.execute(signed.bytes, signed.signature);
    return error === null ? { status: 'sent', digest } : { status: 'failed', reason: error, digest };
  } catch (error) {
    return { status: 'unknown', reason: message(error), digest };
  }
}
