import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FixTrade } from '../../components/swap';
import { build, frozenInput, signAndSend, type Quote, type Signer, type SwapState } from '../../components/swap/send';
import { swapAmountUsd, SwapPlan, SwapStep, WalletList } from '../../components/swap/view';
import type { CurveResponse, SwapInput, SwapResult } from '../../src/contracts';
import { text } from './text';

const grid = (from: number, to: number) => Array.from({ length: 12 }, (_, i) => from * (to / from) ** (i / 11));
const tokensFor = (usd: number) => (60_000_000 * usd) / (60_000 + usd);
const CURVE: CurveResponse = {
  coinType: '0xa::lofi::LOFI',
  buy: grid(50, 20_000).map((usd) => ({ usd, tokens: tokensFor(usd) })),
  sell: grid(tokensFor(50) / 2, tokensFor(20_000)).map((tokens) => ({ tokens, usd: (60_000 * tokens) / (60_000_000 + tokens) })),
  feePct: 0.25,
  iceHoldsUsd: 928,
  stamp: { source: 'Cetus aggregator', at: '2026-12-22T12:00:00Z' },
};
const TOKEN = { symbol: 'LOFI', decimals: 9 };
const INPUT: SwapInput = { sender: '0xme', coinType: CURVE.coinType, amountUsd: 500 };
const QUOTE: Quote = {
  ok: true, tx: 'serialized', expectedOut: '495000000000000', minOut: '490000000000000',
  route: [{ dex: 'cetus', pool: '0xp', feePct: 0.25 }], quotedAt: '2026-12-22T12:00:00Z',
};

const plan = (amountUsd: number, curve: CurveResponse = CURVE) =>
  text(html(<FixTrade curve={curve} amountUsd={amountUsd} token={TOKEN} />));
const step = (state: SwapState) =>
  html(<SwapStep state={state} token={TOKEN} amountUsd={500} onSign={() => {}} onRetry={() => {}} />);
const answer = (body: SwapResult) => vi.fn(async () => Response.json(body));
const DIGEST = TransactionDataBuilder.getDigestFromBytes(new Uint8Array([0])); // bytes 'AA=='
const fakeSigner = () => ({
  sign: vi.fn<Signer['sign']>(async () => ({ bytes: 'AA==', signature: 'sig' })),
  execute: vi.fn<Signer['execute']>(async () => ({ digest: DIGEST, error: null })),
});

afterEach(() => vi.useRealTimers());

describe('план без кошелька', () => {
  test('«Ice holds up to» округляется вниз: 149.6 — «$149»', () => {
    expect(plan(100, { ...CURVE, iceHoldsUsd: 149.6 })).toContain('Ice holds up to $149 ');
  });

  test('A > N: сумма, разбиение, проскальзывание, источник и кнопка кошелька без подписи', () => {
    const shown = plan(3_000);
    expect(shown).toContain('Cracking ice Ice holds up to $928');
    expect(shown).toContain('Split $3,000 into 4 steps of $750');
    expect(shown).toContain('if price recovers between steps');
    expect(shown).toContain('Slippage: 1% · Pool fee cap: 1%');
    expect(shown).toContain('Cetus aggregator · 2026-12-22 12:00 UTC');
    expect(shown).toContain('Connect wallet');
    expect(shown).not.toContain('Sign');
    expect(swapAmountUsd(CURVE, 3_000)).toBe(750);
  });

  test('A ≤ N: разбиения нет, подписываем A', () => {
    const shown = plan(500);
    expect(shown).toContain('Solid ice Ice holds up to $928');
    expect(shown).toContain('Your $500 fits: no split needed.');
    expect(shown).not.toContain('steps');
    expect(swapAmountUsd(CURVE, 500)).toBe(500);
  });

  test('пяти шагов мало: сказано об этом, за раз не больше N', () => {
    expect(plan(20_000)).toContain('into 5 steps of $4,000');
    expect(plan(20_000)).toContain('Each step is still above what the ice holds.');
    expect(swapAmountUsd(CURVE, 20_000)).toBe(928);
  });

  test('лёд не держит, нет котировок, загрузка, ошибка', () => {
    expect(plan(500, { ...CURVE, iceHoldsUsd: null })).toContain('We recommend no amount.');
    expect(swapAmountUsd({ ...CURVE, iceHoldsUsd: null }, 500)).toBeNull();
    expect(plan(500, { ...CURVE, buy: [], sell: [] })).toContain('Unknown No quotes for this token');
    expect(text(html(<FixTrade amountUsd={500} token={TOKEN} />))).toContain('Loading trade plan…');
    expect(text(html(<FixTrade amountUsd={500} token={TOKEN} error="Router timed out" />))).toContain('Source error Router timed out');
  });
});

describe('подпись', () => {
  test('отказ симуляции: причина показана, кнопки подписи нет', async () => {
    const state = await build(INPUT, answer({ ok: false, reason: 'Pool fee above the cap' }));
    expect(text(step(state))).toContain('We do not ask you to sign: Pool fee above the cap');
    expect(text(step(state))).not.toMatch(/simulation/i);
    expect(text(step(state))).not.toContain('Sign swap');
  });

  test('готовая котировка: суммы и кнопка подписи; после отправки digest ссылкой', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) + 5_000 });
    const ready = step({ status: 'ready', quote: QUOTE });
    expect(text(ready)).toContain('You get about 495,000 LOFI, at least 490,000 LOFI.');
    expect(text(ready)).toContain('Sign swap of $500');

    const signer = fakeSigner();
    const sent = await signAndSend(QUOTE, INPUT, signer);
    expect(sent).toEqual({ status: 'sent', digest: DIGEST });
    expect(signer.sign).toHaveBeenCalledWith('serialized');
    expect(signer.execute).toHaveBeenCalledWith('AA==', 'sig');
    expect(step(sent)).toContain(`href="https://suiscan.xyz/mainnet/tx/${DIGEST}"`);
  });

  test('котировка старше 15 с не подписывается, а пересобирается', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) + 15_001 });
    const signer = fakeSigner();
    const state = await signAndSend(QUOTE, INPUT, signer, answer(QUOTE));
    expect(signer.sign).not.toHaveBeenCalled();
    expect(text(step(state))).toContain('older than 15 seconds');
    await signAndSend(QUOTE, INPUT, signer, answer({ ok: false, reason: 'gone' }));
    expect(signer.sign).not.toHaveBeenCalled();
  });

  test('отказ кошелька и ошибка API', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) });
    const signer = fakeSigner();
    signer.sign.mockRejectedValue(new Error('Rejected in wallet'));
    expect(text(step(await signAndSend(QUOTE, INPUT, signer)))).toContain('did not go through: Rejected in wallet');
    expect(signer.execute).not.toHaveBeenCalled();

    const limited = vi.fn(async () => Response.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, { status: 429 }));
    expect(await build(INPUT, limited)).toEqual({ status: 'error', reason: 'Too many requests' });
  });

  test('отправка оборвалась: исход неизвестен, digest виден, «did not go through» нет', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) });
    const signer = fakeSigner();
    signer.execute.mockRejectedValue(new Error('deadline exceeded'));
    const state = await signAndSend(QUOTE, INPUT, signer);
    expect(state).toEqual({ status: 'unknown', reason: 'deadline exceeded', digest: DIGEST });
    expect(step(state)).toContain(`href="https://suiscan.xyz/mainnet/tx/${DIGEST}"`);
    expect(text(step(state))).toContain('Check this transaction before you get a new quote');
    expect(text(step(state))).not.toContain('did not go through');
  });

  test('заморозка входа: подпись и любой исход держат блок, котировка — нет', () => {
    const frozen: SwapState[] = [
      { status: 'signing', quote: QUOTE }, { status: 'sent', digest: DIGEST },
      { status: 'failed', reason: 'x' }, { status: 'unknown', reason: 'x', digest: DIGEST },
    ];
    const free: SwapState[] = [
      { status: 'building' }, { status: 'error', reason: 'x' },
      { status: 'refused', reason: 'x' }, { status: 'ready', quote: QUOTE },
    ];
    for (const state of frozen) expect(frozenInput(state, INPUT)).toBe(INPUT);
    for (const state of free) expect(frozenInput(state, INPUT)).toBeNull();
  });

  test('блок свопа остаётся на месте, когда кривая грузится или источник упал', () => {
    for (const props of [{}, { error: 'down' }, { curve: { ...CURVE, buy: [] } }]) {
      expect(html(<SwapPlan amountUsd={500} {...props}><i>swap block</i></SwapPlan>)).toContain('swap block');
    }
  });
});

test('ошибка подключения кошелька — внутри выпадающего списка, а не под ним', () => {
  const shown = html(<WalletList names={['Slush']} error="User rejected the request" onPick={() => {}} />);
  expect(shown).toMatch(/^<div class="examples">.*Slush.*User rejected the request/);
  // Глубина div возвращается к нулю только на последнем теге: блок ошибки лежит внутри списка, а не рядом.
  let depth = 0;
  const depths = shown.match(/<\/?div\b/g)!.map((tag) => (depth += tag === '<div' ? 1 : -1));
  expect(depths.indexOf(0)).toBe(depths.length - 1);
});
