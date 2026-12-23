import { readFileSync } from 'node:fs';
import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { isValidElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FixTrade } from '../../components/swap';
import { build, frozenInput, heldLimit, received, signAndSend, type Quote, type Signer, type SwapState } from '../../components/swap/send';
import { chosenPlan, DEFAULT_LIMITS, dontBuy, openSheet, planOptions, swapAmountUsd, SwapPlan, SwapStep, WalletList, type Limits, type PlanScenario } from '../../components/swap/view';
import { STROKE, usdSmall } from '../../components/ink/pen.ts';
import { buy, queueUsd, returnedUsd, sell } from '../../lib/curve.ts';
import type { CurveResponse, SwapInput, SwapResult } from '../../src/contracts';
import { SOURCE_LABEL, text } from './text';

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

test('the limits have not reached the quote yet: the Buy button is disabled', () => {
  const button = (pending: boolean) => html(<SwapStep state={{ status: 'ready', quote: QUOTE }} token={TOKEN} amountUsd={500}
    limits={DEFAULT_LIMITS} pending={pending} onSign={() => {}} onRetry={() => {}} />).match(/<button[^>]*>/)![0];
  expect(button(true)).toContain('disabled');
  expect(button(false)).not.toContain('disabled');
});

test("'Loading swap quote…' only while there is no quote; the words are gone and the button stays put: they were in the gap above it", () => {
  expect(step({ status: 'building' })).toContain('</dl><p class="fine">Loading swap quote…</p><button');
  expect(step({ status: 'ready', quote: QUOTE })).toContain('</dl><button');
  const css = readFileSync('components/ink/screens.css', 'utf8');
  const [, gap] = css.match(/\.slip > dl \+ \.ti-btn \{ margin-top: ([^;]+); \}/)!;
  expect(css).toContain(`.slip > dl + .fine { margin: 0; line-height: ${gap}; }`);
});

describe('plan without a wallet', () => {
  test("'Ice holds up to' is rounded down: 149.6 is '$149'", () => {
    expect(plan(100, { ...CURVE, iceHoldsUsd: 149.6 })).toContain('Ice holds up to $149.');
  });

  test('A > N: the amount, the split, the slippage and the wallet button without a signature; no source or time', () => {
    const shown = plan(3_000);
    expect(shown).toContain('Ice holds up to $928. Your $3,000 is more than that.');
    expect(shown).toContain('Four buys of $750');
    expect(shown).toContain('if price recovers between steps');
    expect(shown).toMatch(/Price can move − 1% \+ Fee at most − 1% \+/);
    expect(shown).not.toMatch(SOURCE_LABEL);
    expect(shown).toContain('Connect wallet');
    expect(shown).not.toContain('Buy for');
    expect(swapAmountUsd(CURVE, 3_000)).toBe(750);
  });

  test('A ≤ N: no split, A is signed', () => {
    const shown = plan(500);
    expect(shown).toContain('Ice holds up to $928. Your $500 fits: no split needed.');
    expect(shown).not.toContain('buys of');
    expect(swapAmountUsd(CURVE, 500)).toBe(500);
  });

  test('five steps are not enough: it says so, at most N at a time', () => {
    expect(plan(20_000)).toContain('Five buys of $4,000');
    expect(plan(20_000)).toContain('Each step is still above what the ice holds.');
    expect(swapAmountUsd(CURVE, 20_000)).toBe(928);
  });

  test('the ice does not hold, no quotes, loading, error', () => {
    expect(plan(500, { ...CURVE, iceHoldsUsd: null })).toContain('We recommend no amount.');
    expect(swapAmountUsd({ ...CURVE, iceHoldsUsd: null }, 500)).toBeNull();
    expect(plan(500, { ...CURVE, buy: [], sell: [] })).toContain('No quotes for this token');
    expect(plan(500, { ...CURVE, buy: [], sell: [] })).not.toContain('Source error');
    expect(text(html(<FixTrade limits={DEFAULT_LIMITS} onLimits={() => {}} amountUsd={500} token={TOKEN} />))).toContain('Loading trade plan…');
    expect(text(html(<FixTrade limits={DEFAULT_LIMITS} onLimits={() => {}} amountUsd={500} token={TOKEN} error="Router timed out" />))).toContain('Source error: Router timed out');
  });
});

describe('panel', () => {
  test('three options: the amount to sign and how much does not come back', () => {
    expect(planOptions(CURVE, 3_000)).toEqual([
      { id: 'yours', usd: 3_000, steps: 1 }, { id: 'safe', usd: 928, steps: 1 }, { id: 'split', usd: 750, steps: 4 },
    ]);
    expect(chosenPlan(CURVE, 3_000)?.id).toBe('split');
    expect(chosenPlan(CURVE, 3_000, 'safe')?.usd).toBe(928);
    expect(chosenPlan(CURVE, 500, 'split')?.id).toBe('yours'); // the option is gone
    expect(chosenPlan(CURVE, 20_000)?.id).toBe('safe');
    const shown = plan(3_000);
    expect(shown).toContain('Your size $3,000');
    expect(shown).toContain('Safe size $928');
    // The test curves are x*y=k without a fee; interpolation differs from the formula by a few dollars.
    const back = (usd: number) => { const q = tokensFor(usd); return (60_000 * q) / (60_000_000 + q); };
    const risks = [...shown.matchAll(/\$([\d,]+) at risk/g)].map((m) => Number(m[1]!.replace(',', '')));
    const want = [3_000 - back(3_000), 928 - back(928), 4 * (750 - back(750))];
    expect(risks).toHaveLength(want.length);
    want.forEach((usd, i) => expect(Math.abs(risks[i]! - usd)).toBeLessThan(10));
    expect(shown).toContain('It won’t protect you from people who sell later.');
    // Your own amount and its risk are crossed out, the selected plan is next to them.
    expect(shown).toContain('Pay $3,000 4 x $750 At risk');
    expect(shown).toMatch(/At risk \$2\d\d \$\d\d Price/);
  });

  test("no safe amount: 'Don’t buy' with a reason and a cross, without a wallet or a signature; the plan only after 'Buy anyway'", () => {
    const props = { limits: DEFAULT_LIMITS, amountUsd: 3_000, token: TOKEN, onLimits: () => {} };
    const reason = 'Linked wallets hold 12.0% of supply and can sell before your $3,000';
    const markup = html(<FixTrade {...props} curve={CURVE} blocked={{ reason }} />);
    const shown = text(markup);
    expect(shown).toContain('don’t buy it');
    expect(shown).toContain(`No amount is safe here. ${reason}`);
    expect(shown).toContain('Don’t buy, keep $3,000');
    expect(shown).toContain('Buy anyway, with limits');
    expect(shown).not.toMatch(/Connect wallet|Buy for|Price can move|Ice holds up to/);
    expect(markup).toContain(STROKE.cross);

    // A small entry does not hold either, so buying is not offered at all.
    const none = text(html(<FixTrade {...props} curve={{ ...CURVE, iceHoldsUsd: null }} />));
    expect(none).toContain('don’t buy it');
    expect(none).not.toMatch(/Buy anyway|Connect wallet/);

    // Insisted: the plan and the limits are there, but the smaller size is not called safe.
    const anyway = text(html(<SwapPlan {...props} curve={CURVE} blocked={{ reason }} anyway />));
    expect(anyway).toContain('Smaller size $928');
    expect(anyway).toContain('Don’t buy');
    expect(anyway).not.toMatch(/Safe size|don’t buy it|Ice holds up to/);

    // Not checked does not mean "don’t buy" yet.
    const unknown = text(html(<FixTrade {...props} curve={CURVE} blocked={{ unknown: true }} />));
    expect(unknown).toContain('Not everything is verified, so no amount is called safe.');
    expect(unknown).toContain('Connect wallet');
    expect([dontBuy(CURVE), dontBuy(CURVE, {}), dontBuy(CURVE, {}, true), dontBuy({ ...CURVE, iceHoldsUsd: null }, undefined, true)])
      .toEqual([false, true, false, true]);
  });

  describe('scenario from the heading', () => {
    const SOLD = 2_000_000;
    const story = 'if price returns to where it was before you bought and linked wallets sell first';
    const markup = (scenario?: PlanScenario | null, blocked?: { reason: string }) => html(
      <SwapPlan curve={CURVE} amountUsd={3_000} token={TOKEN} limits={DEFAULT_LIMITS} scenario={scenario} blocked={blocked} />);
    const risks = (scenario?: PlanScenario | null) =>
      [...text(markup(scenario)).matchAll(/(?:Your size|Safe size|buys of) \$[\d,]+ (.+?)(?: at risk|(?= Safe| Four| In))/g)].map((m) => m[1]);
    const lost = (paid: number, back: number) => usdSmall(paid - back);

    test('sellers come earlier: invested minus the exit after them, for parts the coins of all parts', () => {
      const all = 4 * buy(CURVE, 750)!;
      expect(risks({ tokens: SOLD, kept: 1, story })).toEqual([
        lost(3_000, queueUsd(CURVE, 3_000, SOLD)!), lost(928, queueUsd(CURVE, 928, SOLD)!),
        lost(3_000, sell(CURVE, SOLD + all)! - sell(CURVE, SOLD)!),
      ]);
      expect(text(markup({ tokens: SOLD, kept: 1, story }))).toContain(`At risk: what you don’t get back ${story}.`);
    });

    test('nobody sells earlier: the previous numbers; SUI fell: the proceeds are smaller', () => {
      const alone = (kept: number) => [[3_000, 1], [928, 1], [750, 4]].map(([usd, steps]) => lost(usd! * steps!, steps! * returnedUsd(CURVE, usd!)! * kept));
      expect(risks()).toEqual(alone(1));
      expect(risks({ tokens: 0, kept: 0.9, story })).toEqual(alone(0.9));
      expect(risks({ tokens: 0, kept: 0, story })).toEqual(['$3,000', '$928', '$3,000']);
    });

    test("for the full amount it is the number from the heading; it cannot be computed: 'Not checked'; still computing: '…'", () => {
      expect(risks({ tokens: SOLD, kept: 1, story, backUsd: 19 })[0]).toBe('$2,981');
      expect(risks({ tokens: NaN, kept: 1, story, backUsd: null })).toEqual(['Not checked', 'Not checked', 'Not checked']);
      expect(risks(null)).toEqual(['…', '…', '…']);
    });

    test("'don’t buy it': 'Comes back' in print instead of 'At risk'", () => {
      const row = (scenario: PlanScenario | null) => markup(scenario, { reason: 'r' }).match(/<dt>Comes back<\/dt><dd>(.*?)<\/dd>/)![1];
      expect(row({ tokens: SOLD, kept: 1, story, backUsd: 19 })).toBe('$19');
      expect(row({ tokens: SOLD, kept: 1, story, backUsd: null })).toBe('Not checked');
      expect(row(null)).toBe('…');
      const shown = text(markup({ tokens: SOLD, kept: 1, story, backUsd: 19 }, { reason: 'r' }));
      expect(shown).not.toContain('At risk');
      expect(shown).toContain(`Comes back: what you get ${story}.`);
    });

    test('your own amount is crossed out by the queue thresholds, as in the heading: a 30% loss is one line', () => {
      const pay = (tokens: number) => markup({ tokens, kept: 1, story, backUsd: 2_100 }).match(/<dt>Pay<\/dt>.*?<\/dd>/)![0];
      expect(pay(SOLD)).toContain(`d="${STROKE.cracks}"`);
      expect(pay(0)).toContain(`d="${STROKE.throughSmall}"`);
    });
  });

  test('focus goes to the heading, Escape closes, after closing focus is on the button', () => {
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
    onKey({ key: 'Escape' }); // Escape closes the open dialog, not the panel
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

describe('signature', () => {
  test('simulation failure: the reason is shown, there is no sign button', async () => {
    const state = await build(INPUT, answer({ ok: false, reason: 'Pool fee above the cap' }));
    expect(text(step(state))).toContain('We do not ask you to sign: Pool fee above the cap');
    expect(text(step(state))).toContain('Nothing was sent, so nothing is lost.');
    expect(text(step(state))).not.toMatch(/simulation/i);
    expect(text(step(state))).not.toContain('Buy for');
  });

  test.each([
    ['0', '500000', '$0', '$0.50'],
    ['86376', '5000000000', '$0.08', '$5,000'],
  ])('not enough USDC (there is %s): amounts in dollars, without addresses', (available, required, has, needs) => {
    const usdc = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';
    const reason = `Insufficient balance of ${usdc} for owner 0x${'16'.repeat(32)}. Required: ${required}, Available: ${available}`;
    const shown = text(step({ status: 'refused', reason }));
    expect(shown).toContain(`This wallet has ${has} in USDC. The buy needs ${needs}.`);
    expect(shown).toContain('Nothing was sent, so nothing is lost.');
    expect(shown).not.toMatch(/0x|We do not ask/);
  });

  test('no SUI for gas: a phrase without an address', () => {
    const reason = `Invalid argument: Unable to perform gas selection due to insufficient SUI balance (in address balance or coins) for account 0x${'3'.repeat(64)} to satisfy required budget 100000000.`;
    const shown = text(step({ status: 'refused', reason }));
    expect(shown).toContain('This wallet has no SUI for gas.');
    expect(shown).not.toMatch(/0x|budget/);
  });

  test('a shortage of another coin: the reason is unchanged', () => {
    const reason = 'Insufficient balance of 0x2::sui::SUI for owner 0x1. Required: 2, Available: 1';
    expect(text(step({ status: 'refused', reason }))).toContain(`We do not ask you to sign: ${reason}`);
  });

  test('a ready quote: the amounts and the sign button; after sending, the digest is a link', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) + 5_000 });
    const ready = step({ status: 'ready', quote: QUOTE });
    expect(text(ready)).toContain('You get about 495,000 LOFI At least 490,000 LOFI Through cetus, fee 0.25%');
    expect(text(ready)).not.toMatch(SOURCE_LABEL);
    expect(text(ready)).toContain('Buy for $500');

    const signer = fakeSigner();
    const sent = await signAndSend(QUOTE, INPUT, signer);
    expect(sent).toEqual({ status: 'sent', digest: DIGEST });
    expect(signer.sign).toHaveBeenCalledWith('serialized');
    expect(signer.execute).toHaveBeenCalledWith('AA==', 'sig');
    expect(step(sent)).toContain(`href="https://suiscan.xyz/mainnet/tx/${DIGEST}"`);
  });

  test("success shows how much arrived in the wallet; the network did not say: 'Not checked', not zero", async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) });
    const input = { ...INPUT, sender: '0xa1' };
    const long = (hex: string) => `0x${hex.padStart(64, '0')}`;
    const got = { coinType: `${long('a')}::lofi::LOFI`, address: long('a1'), amount: '494000000000000' };
    const usdc = { ...got, coinType: `${long('b')}::usdc::USDC`, amount: '-500000000' };
    const signer = fakeSigner();
    signer.execute.mockResolvedValue({ digest: DIGEST, error: null, changes: [usdc, { ...got, address: long('fee'), amount: '7' }, got] });
    const sent = await signAndSend(QUOTE, input, signer);
    expect(sent).toEqual({ status: 'sent', digest: DIGEST, got: got.amount });
    expect(text(step(sent))).toContain('Buy LOFI Pay $500 You got 494,000 LOFI sent');
    expect(text(step({ status: 'sent', digest: DIGEST }))).toContain('You got Not checked');
    expect(received([usdc, { ...got, amount: '-1' }], input)).toBeUndefined();
  });

  test('a quote older than 15 s is not signed but built again', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) + 15_001 });
    const signer = fakeSigner();
    const onSending = vi.fn();
    const state = await signAndSend(QUOTE, INPUT, signer, answer(QUOTE), onSending);
    expect(signer.sign).not.toHaveBeenCalled();
    expect(onSending).not.toHaveBeenCalled();   // there is no "sending" on the screen: nothing was sent
    expect(text(step(state))).toContain('older than 15 seconds');
    await signAndSend(QUOTE, INPUT, signer, answer({ ok: false, reason: 'gone' }));
    expect(signer.sign).not.toHaveBeenCalled();
  });

  test('wallet rejection and API error', async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) });
    const signer = fakeSigner();
    signer.sign.mockRejectedValue(new Error('Rejected in wallet'));
    expect(text(step(await signAndSend(QUOTE, INPUT, signer)))).toMatch(/not sent.*did not go through: Rejected in wallet Nothing was sent, so nothing is lost\./);
    expect(signer.execute).not.toHaveBeenCalled();

    const limited = vi.fn(async () => Response.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, { status: 429 }));
    expect(await build(INPUT, limited)).toEqual({ status: 'error', reason: 'Too many requests' });
  });

  test("the network cancelled it by a guard limit: 'not sent', the limit that was hit, both amounts and the digest", async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) });
    const signer = fakeSigner();
    signer.execute.mockResolvedValue({ digest: DIGEST, error: 'MoveAbort', held: 'price' });
    const state = await signAndSend(QUOTE, INPUT, signer);
    const shown = text(step(state));
    expect(shown).toContain('not sent');
    expect(shown).toContain('You expected 495,000 LOFI You’d have got under 490,000 LOFI');
    expect(shown).toContain('The price moved more than 1%.');
    // The gas was charged, so "nothing was lost" would be untrue here.
    expect(shown).toContain('Your $500 never left your wallet. Only the network fee was charged.');
    expect(shown).not.toContain('nothing is lost');
    expect(step(state)).toContain(STROKE.cross);
    expect(step(state)).toContain(DIGEST);
    const wide = { slippagePct: 2.5, maxPoolFeePct: 0.7 };
    expect(text(step(state, wide))).toContain('more than 2.5%');
    const fee = text(step({ status: 'failed', reason: 'MoveAbort', held: { limit: 'fee', minOut: QUOTE.minOut, expectedOut: QUOTE.expectedOut } }, wide));
    expect(fee).toContain('above your limit of 0.7%');
    expect(fee).toContain('You expected 495,000 LOFI Your minimum 490,000 LOFI');
    expect(text(step({ status: 'failed', reason: 'no gas', digest: DIGEST }))).not.toMatch(/limit|You expected/);

    const abort = (abortCode: string, module: string) => heldLimit({ message: 'MoveAbort', MoveAbort: { abortCode, location: { module } } });
    expect([abort('1', 'guard'), abort('3', 'guard'), abort('4', 'guard'), abort('2', 'guard'), abort('3', 'pool')])
      .toEqual(['fee', 'price', 'deadline', undefined, undefined]);
    expect(heldLimit({ message: 'err_amount_out_slippage_check_failed' })).toBe('price');
  });

  test("sending was interrupted: the outcome is unknown, the digest is visible, 'did not go through' is not there", async () => {
    vi.useFakeTimers({ now: Date.parse(QUOTE.quotedAt) });
    const signer = fakeSigner();
    signer.execute.mockRejectedValue(new Error('deadline exceeded'));
    const state = await signAndSend(QUOTE, INPUT, signer);
    expect(state).toEqual({ status: 'unknown', reason: 'deadline exceeded', digest: DIGEST });
    expect(step(state)).toContain(`href="https://suiscan.xyz/mainnet/tx/${DIGEST}"`);
    expect(text(step(state))).toContain('Check this transaction before you get a new quote');
    expect(text(step(state))).not.toContain('did not go through');
  });

  test('entry freeze: a signature and any outcome hold the block, a quote does not', () => {
    const frozen: SwapState[] = [
      { status: 'signing', quote: QUOTE }, { status: 'sending', quote: QUOTE }, { status: 'sent', digest: DIGEST },
      { status: 'failed', reason: 'x' }, { status: 'unknown', reason: 'x', digest: DIGEST },
    ];
    const free: SwapState[] = [
      { status: 'building' }, { status: 'error', reason: 'x' },
      { status: 'refused', reason: 'x' }, { status: 'ready', quote: QUOTE },
    ];
    for (const state of frozen) expect(frozenInput(state, INPUT)).toBe(INPUT);
    for (const state of free) expect(frozenInput(state, INPUT)).toBeNull();
  });

  test('the swap block stays in place while the curve is loading or the source is down', () => {
    for (const props of [{}, { error: 'down' }, { curve: { ...CURVE, buy: [] } }, { curve: CURVE, done: true }]) {
      expect(html(<SwapPlan token={TOKEN} limits={DEFAULT_LIMITS} amountUsd={500} {...props}><i>swap block</i></SwapPlan>)).toContain('swap block');
    }
  });
});

test('guard limits: the − and + buttons change only their own limit and stay inside the bounds from thresholds', () => {
  const onLimits = vi.fn();
  // No DOM: the body of the panel is expanded, the components in it have no hooks.
  const buttons = (limits: Limits, locked = false) => {
    const found = new Map<string, ComponentProps<'button'>>();
    const visit = (node: ReactNode): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!isValidElement<{ children?: ReactNode }>(node)) return;
      if (typeof node.type === 'function') return visit((node.type as (props: object) => ReactNode)(node.props));
      const props = node.props as ComponentProps<'button'>;
      if (node.type === 'button' && props['aria-label']) found.set(props['aria-label'], props);
      visit(node.props.children);
    };
    function Probe() {
      const tree = SwapPlan({ curve: CURVE, amountUsd: 500, token: TOKEN, limits, locked, onLimits });
      visit(tree);
      return tree;
    }
    html(<Probe />);
    return found;
  };
  const names = ['Price can move: less', 'Price can move: more', 'Fee at most: less', 'Fee at most: more'];
  const disabled = (limits: Limits, locked?: boolean) => names.map((name) => buttons(limits, locked).get(name)!.disabled);
  const press = (limits: Limits, name: string) => {
    onLimits.mockClear();
    buttons(limits).get(name)!.onClick!({} as never);
    return onLimits.mock.calls[0]![0];
  };
  expect(names.map((name) => press(DEFAULT_LIMITS, name))).toEqual([
    { slippagePct: 0.5, maxPoolFeePct: 1 }, { slippagePct: 1.5, maxPoolFeePct: 1 },
    { slippagePct: 1, maxPoolFeePct: 0.9 }, { slippagePct: 1, maxPoolFeePct: 1.1 },
  ]);
  expect(press({ slippagePct: 1, maxPoolFeePct: 0.7 }, 'Fee at most: more').maxPoolFeePct).toBe(0.8);   // not 0.7999999999999999
  expect(disabled(DEFAULT_LIMITS)).toEqual([false, false, false, false]);
  expect(disabled({ slippagePct: 0.5, maxPoolFeePct: 0.3 })).toEqual([true, false, true, false]);
  expect(disabled({ slippagePct: 10, maxPoolFeePct: 3 })).toEqual([false, true, false, true]);
  expect(disabled(DEFAULT_LIMITS, true)).toEqual([true, true, true, true]);
});

test('a wallet connection error is inside the dropdown, not under it', () => {
  const shown = html(<WalletList names={['Slush']} error="User rejected the request" onPick={() => {}} />);
  expect(shown).toMatch(/^<div class="examples">.*Slush.*User rejected the request/);
  // The div depth returns to zero only at the last tag: the error block is inside the list, not next to it.
  let depth = 0;
  const depths = shown.match(/<\/?div\b/g)!.map((tag) => (depth += tag === '<div' ? 1 : -1));
  expect(depths.indexOf(0)).toBe(depths.length - 1);
});

test("the sell grid ends before the size: the risk is given from below, 'over $…', not 'unknown at risk'", () => {
  const short = { ...CURVE, sell: CURVE.sell.slice(0, 8) };
  const shown = plan(20_000, short);
  expect(shown).toContain('Your size $20,000 over $5,357 at risk');
  expect(shown).not.toMatch(/unknown/i);
});

test("'Don’t buy' and 'Buy anyway' move focus to the heading before the button disappears", () => {
  const calls: unknown[] = [];
  const press = (anyway: boolean, label: string) => {
    let click: (() => void) | undefined;
    let ref: { current: unknown } | undefined;
    const visit = (node: ReactNode): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!isValidElement<{ children?: ReactNode; onClick?: () => void; ref?: { current: unknown } }>(node)) return;
      if (node.type === 'h2') ref = node.props.ref;
      if (typeof node.type === 'function') return visit((node.type as (props: object) => ReactNode)(node.props));
      if (node.type === 'button' && node.props.children === label) click = node.props.onClick;
      visit(node.props.children);
    };
    function Probe() {
      const tree = SwapPlan({
        curve: CURVE, amountUsd: 3_000, token: TOKEN, limits: DEFAULT_LIMITS, blocked: { reason: 'r' }, anyway,
        onAnyway: (on) => calls.push(on),
      });
      visit(tree);
      return tree;
    }
    html(<Probe />);
    ref!.current = { focus: () => calls.push('focus') };
    click!();
  };
  press(true, 'Don’t buy');
  press(false, 'Buy anyway, with limits');
  expect(calls).toEqual(['focus', false, 'focus', true]);
});
