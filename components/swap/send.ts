import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';
import type { SwapInput, SwapResult } from '../../src/contracts';
import { QUOTE_STALE_MS } from '../../lib/thresholds';
import { load } from '../load';

export type Quote = Extract<SwapResult, { ok: true }>;

export type SwapState =
  | { status: 'building' }
  | { status: 'error'; reason: string }
  | { status: 'refused'; reason: string }
  | { status: 'ready'; quote: Quote; refreshed?: boolean }
  | { status: 'signing'; quote: Quote }                 // the wallet is asking the user: nothing has been sent
  | { status: 'sending'; quote: Quote }
  // got: what arrived, from the network; missing: the network didn't say
  | { status: 'sent'; digest: string; got?: string }
  // certainly didn't happen: refused by the wallet or the network; held: aborted by a guard limit
  | { status: 'failed'; reason: string; digest?: string; held?: Held }
  // the submission broke off: the transaction may have been sent
  | { status: 'unknown'; reason: string; digest: string };

export type Limit = 'price' | 'fee' | 'deadline';
/** The abort doesn't report the real output, so both amounts come from the quote. */
export interface Held { limit: Limit; minOut: string; expectedOut: string }

interface BalanceChange { coinType: string; address: string; amount: string }
export function received(changes: BalanceChange[], { sender, coinType }: SwapInput): string | undefined {
  const own = changes.find((change) => normalizeStructTag(change.coinType) === normalizeStructTag(coinType)
    && normalizeSuiAddress(change.address) === normalizeSuiAddress(sender));
  return own && BigInt(own.amount) > 0n ? own.amount : undefined;
}

// Abort codes of move/thinice, as in GUARD_ABORTS of the swap module.
const GUARD_LIMITS: Record<string, Limit> = { 1: 'fee', 3: 'price', 4: 'deadline' };

export function heldLimit({ message, MoveAbort: abort }: {
  message: string;
  MoveAbort?: { abortCode: string; location?: { module?: string }; cleverError?: { constantName?: string } };
}): Limit | undefined {
  // routerSwap with the same slippage aborts before guard::close: that is the same price limit.
  if (`${message} ${abort?.cleverError?.constantName}`.includes('err_amount_out_slippage_check_failed')) return 'price';
  return abort?.location?.module === 'guard' ? GUARD_LIMITS[abort.abortCode] : undefined;
}

export interface Signer {
  sign(tx: string): Promise<{ bytes: string; signature: string }>;
  execute(bytes: string, signature: string): Promise<{ digest: string; error: string | null; held?: Limit; changes?: BalanceChange[] }>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * While signing and while the result is shown, new input must not unmount the block: the digest would
 * be lost and a second purchase offered.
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

/** A quote older than 15 s is never signed: the new numbers are shown for another press. */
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
    digest = TransactionDataBuilder.getDigestFromBytes(fromBase64(signed.bytes));
  } catch (error) {
    return { status: 'failed', reason: message(error) };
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
