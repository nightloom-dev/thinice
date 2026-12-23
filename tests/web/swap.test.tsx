import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { isValidElement, type ChangeEvent, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FixTrade } from '../../components/swap';
import { build, frozenInput, heldLimit, signAndSend, type Quote, type Signer, type SwapState } from '../../components/swap/send';
import { chosenPlan, DEFAULT_LIMITS, openSheet, planOptions, swapAmountUsd, SwapPlan, SwapStep, WalletList } from '../../components/swap/view';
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
  text(html(<FixTrade limits={DEFAULT_LIMITS} onLimits={() => {}} curve={curve} amountUsd={amountUsd} token={TOKEN} />));
const step = (state: SwapState, limits = DEFAULT_LIMITS) =>
  html(<SwapStep state={state} token={TOKEN} amountUsd={500} limits={limits} onSign={() => {}} onRetry={() => {}} />);
const answer = (body: SwapResult) => vi.fn(async () => Response.json(body));
const DIGEST = TransactionDataBuilder.getDigestFromBytes(new Uint8Array([0])); // bytes 'AA=='
const fakeSigner = () => ({
  sign: vi.fn<Signer['sign']>(async () => ({ bytes: 'AA==', signature: 'sig' })),
  execute: vi.fn<Signer['execute']>(async () => ({ digest: DIGEST, error: null })),
});

afterEach(() => vi.useRealTimers());

test('пределы ещё не дошли до котировки — кнопка Buy disabled', () => {
  const button = (pending: boolean) => html(<SwapStep state={{ status: 'ready', quote: QUOTE }} token={TOKEN} amountUsd={500}
    limits={DEFAULT_LIMITS} pending={pending} onSign={() => {}} onRetry={() => {}} />).match(/<button[^>]*>/)![0];
  expect(button(true)).toContain('disabled');
  expect(button(false)).not.toContain('disabled');
});

describe('план без кошелька', () => {
  test('«Ice holds up to» округляется вниз: 149.6 — «$149»', () => {
    expect(plan(100, { ...CURVE, iceHoldsUsd: 149.6 })).toContain('Ice holds up to $149 ');
  });

  test('A > N: сумма, разбиение, проскальзывание, источник и кнопка кошелька без подписи', () => {
    const shown = plan(3_000);
    expect(shown).toContain('Thin ice Ice holds up to $928');
    expect(shown).toContain('Four buys of $750');
    expect(shown).toContain('if price recovers between steps');
    expect(shown).toContain('Price can move at most 1% Pool fee can be at most 1%');
    expect(shown).toContain('Cetus aggregator · 2026-12-22 12:00 UTC');
    expect(shown).toContain('Connect wallet');
    expect(shown).not.toContain('Buy for');
    expect(swapAmountUsd(CURVE, 3_000)).toBe(750);
  });

  test('A ≤ N: разбиения нет, подписываем A', () => {
    const shown = plan(500);
    expect(shown).toContain('Safe Ice holds up to $928');
    expect(shown).toContain('Your $500 fits: no split needed.');
    expect(shown).not.toContain('buys of');
    expect(swapAmountUsd(CURVE, 500)).toBe(500);
  });

  test('пяти шагов мало: сказано об этом, за раз не больше N', () => {
    expect(plan(20_000)).toContain('Five buys of $4,000');
    expect(plan(20_000)).toContain('Each step is still above what the ice holds.');
    expect(swapAmountUsd(CURVE, 20_000)).toBe(928);
  });

  test('лёд не держит, нет котировок, загрузка, ошибка', () => {
    expect(plan(500, { ...CURVE, iceHoldsUsd: null })).toContain('We recommend no amount.');
    expect(swapAmountUsd({ ...CURVE, iceHoldsUsd: null }, 500)).toBeNull();
    expect(plan(500, { ...CURVE, buy: [], sell: [] })).toContain('Unknown No quotes for this token');
    expect(text(html(<FixTrade limits={DEFAULT_LIMITS} onLimits={() => {}} amountUsd={500} token={TOKEN} />))).toContain('Loading trade plan…');
    expect(text(html(<FixTrade limits={DEFAULT_LIMITS} onLimits={() => {}} amountUsd={500} token={TOKEN} error="Router timed out" />))).toContain('Source error Router timed out');
  });
});

describe('панель', () => {
  test('три варианта: сумма подписи и сколько не вернётся', () => {
    expect(planOptions(CURVE, 3_000)).toEqual([
      { id: 'yours', usd: 3_000, steps: 1 }, { id: 'safe', usd: 928, steps: 1 }, { id: 'split', usd: 750, steps: 4 },
    ]);
    expect(chosenPlan(CURVE, 3_000)?.id).toBe('split');
    expect(chosenPlan(CURVE, 3_000, 'safe')?.usd).toBe(928);
    expect(chosenPlan(CURVE, 500, 'split')?.id).toBe('yours'); // варианта больше нет
    expect(chosenPlan(CURVE, 20_000)?.id).toBe('safe');
    const shown = plan(3_000);
    expect(shown).toContain('Your size $3,000');
    expect(shown).toContain('Safe size $928');
    // Кривые теста — x*y=k без комиссии; интерполяция расходится с формулой на доллары.
    const back = (usd: number) => { const q = tokensFor(usd); return (60_000 * q) / (60_000_000 + q); };
    const risks = [...shown.matchAll(/−\$([\d,]+) at risk/g)].map((m) => Number(m[1]!.replace(',', '')));
    const want = [3_000 - back(3_000), 928 - back(928), 4 * (750 - back(750))];
    expect(risks).toHaveLength(want.length);
    want.forEach((usd, i) => expect(Math.abs(risks[i]! - usd)).toBeLessThan(10));
    expect(shown).toContain('It won’t protect you from people who sell later.');
  });

  test('фокус на заголовок, Escape закрывает, после закрытия фокус на кнопке', () => {
    let onKey: (event: { key: string }) => void = () => {};
    let dialog: object | null = null;
    const opener = { focus: vi.fn() };
    const heading = { focus: vi.fn() };
    const doc = {
      activeElement: opener,
      querySelector: () => dialog,
      addEventListener: (_: string, listener: typeof onKey) => { onKey = listener; },
      removeEventListener: vi.fn(),
    };
    const close = vi.fn();
    const cleanup = openSheet(doc as unknown as Document, heading as unknown as HTMLElement, close);
    expect(heading.focus).toHaveBeenCalled();
    onKey({ key: 'Enter' });
    dialog = {};
    onKey({ key: 'Escape' }); // Escape закрывает открытый dialog, а не панель
    expect(close).not.toHaveBeenCalled();
    dialog = null;
    onKey({ key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
    expect(opener.focus).not.toHaveBeenCalled();
    cleanup();
    expect(opener.focus).toHaveBeenCalled();
    expect(doc.removeEventListener).toHaveBeenCalledWith('keydown', onKey);
  });
});

describe('подпись', () => {
  test('отказ симуляции: причина показана, кнопки подписи нет', async () => {
    const state = await build(INPUT, answer({ ok: false, reason: 'Pool fee above the cap' }));
    expect(text(step(state))).toContain('We do not ask you to sign: Pool fee above the cap');
    expect(text(step(state))).not.toMatch(/simulation/i);
    expect(text(step(state))).not.toContain('Buy for');
  });

  test('готовая котировка: суммы и кнопка подписи; после отправки digest ссылкой', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) + 5_000 });
    const ready = step({ status: 'ready', quote: QUOTE });
    expect(text(ready)).toContain('You get about 495,000 LOFI, at least 490,000 LOFI.');
    expect(text(ready)).toContain('Buy for $500 with a shield');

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

  test('сеть отменила по пределу щита: «The shield held» с пределом и digest', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) });
    const signer = fakeSigner();
    signer.execute.mockResolvedValue({ digest: DIGEST, error: 'MoveAbort', held: 'price' });
    const state = await signAndSend(QUOTE, INPUT, signer);
    expect(text(step(state))).toContain('The shield held');
    expect(text(step(state))).toContain('more than 1%: you would have got less than 490,000 LOFI');
    expect(step(state)).toContain(DIGEST);
    const wide = { slippagePct: 2.5, maxPoolFeePct: 0.7 };
    expect(text(step(state, wide))).toContain('more than 2.5%');
    expect(text(step({ status: 'failed', reason: 'MoveAbort', held: { limit: 'fee', minOut: '1' } }, wide)))
      .toContain('above your limit of 0.7%');
    expect(text(step({ status: 'failed', reason: 'no gas', digest: DIGEST }))).not.toContain('shield held');

    const abort = (abortCode: string, module: string) => heldLimit({ message: 'MoveAbort', MoveAbort: { abortCode, location: { module } } });
    expect([abort('1', 'guard'), abort('3', 'guard'), abort('4', 'guard'), abort('2', 'guard'), abort('3', 'pool')])
      .toEqual(['fee', 'price', 'deadline', undefined, undefined]);
    expect(heldLimit({ message: 'err_amount_out_slippage_check_failed' })).toBe('price');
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
      expect(html(<SwapPlan limits={DEFAULT_LIMITS} amountUsd={500} {...props}><i>swap block</i></SwapPlan>)).toContain('swap block');
    }
  });
});

test('ползунки щита: диапазоны из thresholds, подпись с aria-valuetext, движение меняет только свой предел', () => {
  const onLimits = vi.fn();
  const inputs: ComponentProps<'input'>[] = [];
  // Без DOM: разворачиваем тело панели, компоненты в нём без хуков.
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isValidElement<{ children?: ReactNode }>(node)) return;
    if (typeof node.type === 'function') return visit((node.type as (props: object) => ReactNode)(node.props));
    if (node.type === 'input' && (node.props as ComponentProps<'input'>).type === 'range') inputs.push(node.props as ComponentProps<'input'>);
    visit(node.props.children);
  };
  function Probe() {
    const tree = SwapPlan({ curve: CURVE, amountUsd: 500, limits: DEFAULT_LIMITS, onLimits });
    visit(tree);
    return tree;
  }
  const shown = html(<Probe />);
  expect(inputs.map((i) => [i.min, i.max, i.step, i.value, i['aria-valuetext']]))
    .toEqual([[0.5, 10, 0.5, 1, '1%'], [0.3, 3, 0.1, 1, '1%']]);
  expect(shown).toMatch(/<label>Price can move at most <b>1%<\/b><input type="range"/);
  inputs.forEach((i, n) => i.onChange!({ target: { value: ['2.5', '0.7'][n] } } as ChangeEvent<HTMLInputElement>));
  expect(onLimits.mock.calls).toEqual([[{ slippagePct: 2.5, maxPoolFeePct: 1 }], [{ slippagePct: 1, maxPoolFeePct: 0.7 }]]);
  expect(html(<SwapPlan curve={CURVE} amountUsd={500} limits={DEFAULT_LIMITS} locked />)).toMatch(/<fieldset class="guards" disabled="">/);
});

test('ошибка подключения кошелька — внутри выпадающего списка, а не под ним', () => {
  const shown = html(<WalletList names={['Slush']} error="User rejected the request" onPick={() => {}} />);
  expect(shown).toMatch(/^<div class="examples">.*Slush.*User rejected the request/);
  // Глубина div возвращается к нулю только на последнем теге: блок ошибки лежит внутри списка, а не рядом.
  let depth = 0;
  const depths = shown.match(/<\/?div\b/g)!.map((tag) => (depth += tag === '<div' ? 1 : -1));
  expect(depths.indexOf(0)).toBe(depths.length - 1);
});
