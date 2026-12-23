// Своп из браузера (SPEC §7.2): сборка через /api/swap, подпись кошельком, отправка (A-14).
import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';
import type { SwapInput, SwapResult } from '../../src/contracts';
import { QUOTE_STALE_MS } from '../../lib/thresholds';
import { load } from '../load';

export type Quote = Extract<SwapResult, { ok: true }>;

export type SwapState =
  | { status: 'building' }
  | { status: 'error'; reason: string }                  // /api/swap не ответил
  | { status: 'refused'; reason: string }                // buildSwap отказал, причина — в reason
  | { status: 'ready'; quote: Quote; refreshed?: boolean }
  | { status: 'signing'; quote: Quote }                 // кошелёк спрашивает человека: в сеть ещё ничего не ушло
  | { status: 'sending'; quote: Quote }                 // подписано, ждём сеть
  | { status: 'sent'; digest: string; got?: string }     // got — сколько пришло по данным сети; нет — сеть не сказала
  // точно не прошёл: отказ кошелька или сети; held — сеть отменила по пределу щита
  | { status: 'failed'; reason: string; digest?: string; held?: Held }
  | { status: 'unknown'; reason: string; digest: string }; // отправка оборвалась: транзакция могла уйти в сеть

export type Limit = 'price' | 'fee' | 'deadline';
/** Какой предел сработал и две суммы котировки: сколько вышло бы на самом деле, сеть в отказе не сообщает. */
export interface Held { limit: Limit; minOut: string; expectedOut: string }

interface BalanceChange { coinType: string; address: string; amount: string }
/** Сколько купленной монеты пришло на кошелёк. */
export function received(changes: BalanceChange[], { sender, coinType }: SwapInput): string | undefined {
  const own = changes.find((change) => normalizeStructTag(change.coinType) === normalizeStructTag(coinType)
    && normalizeSuiAddress(change.address) === normalizeSuiAddress(sender));
  return own && BigInt(own.amount) > 0n ? own.amount : undefined;
}

// Коды отказа guard (move/thinice), как в GUARD_ABORTS модуля swap.
const GUARD_LIMITS: Record<string, Limit> = { 1: 'fee', 3: 'price', 4: 'deadline' };

/** Какой предел щита отменил сделку в сети; другой отказ — undefined. */
export function heldLimit({ message, MoveAbort: abort }: {
  message: string;
  MoveAbort?: { abortCode: string; location?: { module?: string }; cleverError?: { constantName?: string } };
}): Limit | undefined {
  // routerSwap с тем же проскальзыванием падает раньше guard::close: это тот же предел цены.
  if (`${message} ${abort?.cleverError?.constantName}`.includes('err_amount_out_slippage_check_failed')) return 'price';
  return abort?.location?.module === 'guard' ? GUARD_LIMITS[abort.abortCode] : undefined;
}

export interface Signer {
  sign(tx: string): Promise<{ bytes: string; signature: string }>;
  execute(bytes: string, signature: string): Promise<{ digest: string; error: string | null; held?: Limit; changes?: BalanceChange[] }>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Вход, на котором блок свопа заморожен: пока идёт подпись и пока показан исход, новая сумма, кривая
 * или кошелёк не должны размонтировать блок — иначе пропадёт digest и появится кнопка повторной покупки.
 */
export function frozenInput(state: SwapState, input: SwapInput): SwapInput | null {
  const frozen = ['signing', 'sending', 'sent', 'failed', 'unknown'].includes(state.status);
  return frozen ? input : null;
}

export async function build(input: SwapInput, request: typeof fetch = fetch): Promise<SwapState> {
  const { data, error } = await load<SwapResult>('/api/swap', input, request);
  if (error) return { status: 'error', reason: error.message };
  return data!.ok ? { status: 'ready', quote: data! } : { status: 'refused', reason: data!.reason };
}

/**
 * Котировка старше 15 с не подписывается: пересобираем и показываем новые числа (ещё одно нажатие).
 * `onSending` — подпись есть, транзакция уходит в сеть.
 */
export async function signAndSend(
  quote: Quote, input: SwapInput, signer: Signer, request: typeof fetch = fetch, onSending?: () => void,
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
  onSending?.();
  try {
    const { error, held, changes = [] } = await signer.execute(signed.bytes, signed.signature);
    if (error === null) return { status: 'sent', digest, got: received(changes, input) };
    const { minOut, expectedOut } = quote;
    return { status: 'failed', reason: error, digest, ...(held && { held: { limit: held, minOut, expectedOut } }) };
  } catch (error) {
    return { status: 'unknown', reason: message(error), digest };
  }
}
