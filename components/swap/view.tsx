import { normalizeStructTag } from '@mysten/sui/utils';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { USDC } from '../../src/contracts/network';
import type { CurveResponse, SwapInput } from '../../src/contracts';
import { buy, returnedUsd, splitPlan } from '../../lib/curve';
import {
  MAX_POOL_FEE_PCT, MAX_POOL_FEE_RANGE_PCT, SLIPPAGE_PCT, SLIPPAGE_RANGE_PCT, SWAP_DEADLINE_MS,
} from '../../lib/thresholds';
import { Button } from '../ink/forms.tsx';
import { Over, Pen, Struck, Tick } from '../ink/marks.tsx';
import { backText, cx, iceOf, shortAddress, STROKE } from '../ink/pen.ts';
import { Writing } from '../ink/writing.tsx';
import { type Exit, exitOf, type noSafeAmount } from '../safe';
import { outcomeLevel } from '../token-screen/model';
import { usdCents as usd, usdFloor, usdSmall } from '../ui';
import type { Held, SwapState } from './send';

export interface Token { symbol: string; decimals: number | null }

export type Limits = Required<Pick<SwapInput, 'slippagePct' | 'maxPoolFeePct'>>;
export const DEFAULT_LIMITS: Limits = { slippagePct: SLIPPAGE_PCT, maxPoolFeePct: MAX_POOL_FEE_PCT };
const GUARDS = [
  ['slippagePct', 'Price can move', SLIPPAGE_RANGE_PCT],
  ['maxPoolFeePct', 'Fee at most', MAX_POOL_FEE_RANGE_PCT],
] as const;

const floorCents = (n: number) => Math.floor(n * 100) / 100;

/** Never more than the safe limit. null: no safe amount. */
export function swapAmountUsd(curve: CurveResponse, amountUsd: number): number | null {
  const ice = curve.iceHoldsUsd;
  if (ice === null) return null;
  const step = splitPlan(curve, amountUsd)?.stepUsd ?? amountUsd;
  return floorCents(Math.min(step, ice));
}

export type PlanId = 'yours' | 'safe' | 'split';
export interface PlanOption { id: PlanId; usd: number; steps: number }   // usd is the amount of one signature

/** Empty: even a small entry doesn't hold. */
export function planOptions(curve: CurveResponse, amountUsd: number): PlanOption[] {
  const ice = curve.iceHoldsUsd;
  if (ice === null) return [];
  const options: PlanOption[] = [{ id: 'yours', usd: floorCents(amountUsd), steps: 1 }];
  if (amountUsd > ice) options.push({ id: 'safe', usd: floorCents(ice), steps: 1 });
  const split = splitPlan(curve, amountUsd);
  if (split) options.push({ id: 'split', usd: floorCents(split.stepUsd), steps: split.steps });
  return options;
}

export function chosenPlan(curve: CurveResponse, amountUsd: number, choice?: PlanId): PlanOption | undefined {
  const options = planOptions(curve, amountUsd);
  const usdByDefault = swapAmountUsd(curve, amountUsd);
  return options.find((o) => o.id === choice)
    // From the end: with equal amounts (step = limit) it is the split.
    ?? [...options].reverse().find((o) => o.usd === usdByDefault);
}

const STEP_WORDS: Record<number, string> = { 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five' };
const PLAN_NAMES: Record<PlanId, (o: PlanOption) => string> = {
  yours: () => 'Your size',
  safe: () => 'Safe size',
  split: (o) => `${STEP_WORDS[o.steps]} buys of`,
};

type Blocked = ReturnType<typeof noSafeAmount>;

export const dontBuy = (curve: CurveResponse, blocked?: Blocked, anyway?: boolean) =>
  curve.iceHoldsUsd === null || (blocked !== undefined && !blocked.unknown && !anyway);

export const quotable = ({ curve, error }: Pick<PlanProps, 'curve' | 'error'>): CurveResponse | null =>
  (error === undefined && curve && curve.buy.length > 0 && curve.sell.length > 0 ? curve : null);

export interface PlanScenario {
  tokens: number;                      // coins sold before you; NaN: unknown
  kept: number;                        // share of the proceeds: below 1 if SUI fell, 0 if sales are blocked
  backUsd?: number | null;             // for the whole amount at once
  atMost?: boolean;                    // backUsd is an upper bound
  tvlUsd?: number;                     // for the bound past the curve
  more?: boolean;                      // there may be more sellers than `tokens` counts
  story: string;
}
const SELL_FIRST: PlanScenario = { tokens: 0, kept: 1, story: 'if price returns to where it was before you bought' };

/** usd null: the curve can't tell; undefined: the scenario is still being calculated. */
type Counted = Exit | undefined;
function comesBack(curve: CurveResponse, { id, usd: each, steps }: PlanOption, scenario: PlanScenario | null): Counted {
  if (!scenario) return undefined;
  const { tokens, kept, backUsd, atMost, tvlUsd = 0, more } = scenario;
  if (id === 'yours' && backUsd !== undefined) return { usd: backUsd, atMost };
  if (kept === 0) return { usd: 0 };
  // If others sell first, you hold the coins of every part; otherwise the parts are sold one by
  // one and the price recovers in between.
  const exits = tokens === 0 ? steps : 1;
  const bought = buy(curve, each);
  const back: Exit = bought === null ? { usd: null } : exitOf(curve, each, tokens, tvlUsd, { holding: bought * (steps / exits), more });
  return back.usd === null ? back : { ...back, usd: exits * back.usd * kept };
}
function atRisk(curve: CurveResponse, plan: PlanOption, scenario: PlanScenario | null): Counted {
  const back = comesBack(curve, plan, scenario);
  return back?.usd == null ? back : { ...back, usd: Math.max(0, plan.steps * plan.usd - back.usd) };
}
const counted = (sum: Counted) => (sum === undefined ? '…' : sum.usd === null ? 'Not checked' : backText(sum.usd, sum.atMost));
const risked = (sum: Counted) => (sum?.atMost && sum.usd !== null ? `over ${usd(Math.floor(sum.usd))}` : counted(sum));
const Risk = ({ sum, size = 'value', after }: { sum: Counted; size?: 'value' | 'small'; after?: string }) =>
  (sum?.usd == null ? counted(sum) : <Pen size={size}>{risked(sum)}{after}</Pen>);

const Row = ({ name, long, children }: { name: string; long?: boolean; children: ReactNode }) => (
  <div><dt>{name}</dt><dd className={long ? 'long' : undefined}>{children}</dd></div>
);

function Step({ name, value, range: { min, max, step }, locked, onChange }: {
  name: string; value: number; range: typeof SLIPPAGE_RANGE_PCT; locked?: boolean; onChange: (value: number) => void;
}) {
  // A step of 0.1 collects a binary tail: 0.7 + 0.1 = 0.7999999999999999.
  const by = (change: number) => onChange(Math.min(max, Math.max(min, Number((value + change).toFixed(1)))));
  return (
    <span className="step">
      <button type="button" aria-label={`${name}: less`} disabled={locked || value <= min} onClick={() => by(-step)}>−</button>
      <b className="print-row" aria-live="polite">{value}%</b>
      <button type="button" aria-label={`${name}: more`} disabled={locked || value >= max} onClick={() => by(step)}>+</button>
    </span>
  );
}

function tokens(raw: string, { symbol, decimals }: Token) {
  if (decimals === null) return `${raw} smallest units of ${symbol}`;
  return `${(Number(raw) / 10 ** decimals).toLocaleString('en-US', { maximumSignificantDigits: 6 })} ${symbol}`;
}

const TxLink = ({ digest }: { digest: string }) => (
  <a href={`https://suiscan.xyz/mainnet/tx/${encodeURIComponent(digest)}`} title={digest} target="_blank" rel="noreferrer">
    Transaction {shortAddress(digest)}
  </a>
);

function shortfall(reason: string): string | undefined {
  if (reason.includes('insufficient SUI balance')) return 'This wallet has no SUI for gas.';
  const found = /Insufficient balance of (\S+) for owner \S+ Required: (\d+), Available: (\d+)/.exec(reason);
  if (!found || normalizeStructTag(found[1]!) !== USDC.type) return undefined;
  // Rounded down to a cent: never overstate what the wallet has.
  const dollars = (raw: string) => {
    const cents = Math.floor(Number(raw) / 10 ** (USDC.decimals - 2));
    return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;
  };
  return `This wallet has ${dollars(found[3]!)} in USDC. The buy needs ${dollars(found[2]!)}.`;
}

function heldText(limit: Held['limit'], { slippagePct, maxPoolFeePct }: Limits) {
  if (limit === 'price') return `The price moved more than ${slippagePct}%.`;
  if (limit === 'fee') return `A pool fee was above your limit of ${maxPoolFeePct}%.`;
  return `The trade did not run within ${SWAP_DEADLINE_MS / 1000} seconds.`;
}

interface SwapProps {
  state: SwapState; token: Token; amountUsd: number;
  limits: Limits;
  pending?: boolean;
  after?: ReactNode;
  onSign: () => void; onRetry: () => void;
}

function Outcome({ token, amountUsd, stamp, mark, rows, children }: Pick<SwapProps, 'token' | 'amountUsd'> & {
  stamp: string; mark?: 'cross' | 'tick'; rows?: ReactNode; children: ReactNode;
}) {
  // A new attempt gets another one, so the pen writes again.
  const order = useId();
  return (
    <>
      <Writing className="outcome" answer={`${order} ${stamp}`} budgetMs={600}>
        <dl>
          <Row name="Buy">{token.symbol}</Row>
          <Row name="Pay">{usd(amountUsd)}</Row>
          {rows}
          {mark === 'cross' && <Over d={STROKE.cross} width="6px" />}
        </dl>
        <Pen as="p" size="total" className="stamp">{stamp}{mark === 'tick' && <Tick />}</Pen>
      </Writing>
      {children}
    </>
  );
}

// No wrapper: .slip works on direct children of the panel.
export function SwapStep({ state, token, amountUsd, limits, pending, after, onSign, onRetry }: SwapProps) {
  const requote = <Button onClick={onRetry}>Get a new quote</Button>;
  const back = <Button onClick={onRetry}>Back to the order</Button>;
  const order = { token, amountUsd };
  switch (state.status) {
    case 'error':
      return <><p role="status">Source error: {state.reason}</p>{requote}</>;
    case 'refused':
      return (
        <>
          <Pen as="p" size="total" className="stamp">not sent</Pen>
          <p role="status">{shortfall(state.reason) ?? `We do not ask you to sign: ${state.reason}`}</p>
          <p>Nothing was sent, so nothing is lost.</p>
          {requote}
        </>
      );
    case 'building':
    case 'ready':
    case 'signing': {
      const quote = state.status === 'building' ? undefined : state.quote;
      return (
        <>
          {state.status === 'ready' && state.refreshed && (
            <p role="status">The quote was older than 15 seconds. Check the new numbers and sign again.</p>
          )}
          <dl aria-busy={!quote}>
            <Row name="You get about" long>{quote ? <Pen size="value">{tokens(quote.expectedOut, token)}</Pen> : '…'}</Row>
            <Row name="At least" long>{quote ? tokens(quote.minOut, token) : '…'}</Row>
            <Row name="Through" long>{quote?.route.map((hop) => `${hop.dex}, fee ${hop.feePct}%`).join('; ') ?? '…'}</Row>
          </dl>
          {!quote && <p className="fine">Loading swap quote…</p>}
          <Button variant="primary" disabled={pending || state.status !== 'ready'} onClick={onSign}>Buy for {usd(amountUsd)}</Button>
        </>
      );
    }
    case 'sending':
      return (
        <Outcome {...order} stamp="sending" rows={
          <>
            <Row name="You get about" long><Pen size="value" ink={false}>{tokens(state.quote.expectedOut, token)}</Pen></Row>
            <Row name="At least" long>{tokens(state.quote.minOut, token)}</Row>
          </>
        }>
          <p className="await" role="status">You signed it. Waiting for the network…</p>
        </Outcome>
      );
    case 'sent':
      return (
        <Outcome {...order} stamp="sent" mark="tick" rows={
          <Row name="You got" long>{state.got === undefined ? 'Not checked' : <Pen size="value">{tokens(state.got, token)}</Pen>}</Row>
        }>
          <p role="status">Both limits held. What happens next depends on who sells before you.</p>
          <p><TxLink digest={state.digest} /></p>
          {after}
          {back}
        </Outcome>
      );
    case 'unknown':
      return (
        <Outcome {...order} stamp="not confirmed" rows={<Row name="You got">Not checked</Row>}>
          <p role="status">We could not confirm the swap: {state.reason}. It may have been sent.</p>
          <p>Check this transaction before you get a new quote: <TxLink digest={state.digest} /></p>
          {requote}
        </Outcome>
      );
    case 'failed': {
      const { held, digest, reason } = state;
      return (
        <Outcome {...order} stamp="not sent" mark="cross" rows={held && (
          <>
            <Row name="You expected" long>{tokens(held.expectedOut, token)}</Row>
            {held.limit === 'price'
              ? <Row name="You’d have got" long>under {tokens(held.minOut, token)}</Row>
              : <Row name="Your minimum" long>{tokens(held.minOut, token)}</Row>}
          </>
        )}>
          <p role="status">{held ? heldText(held.limit, limits) : `The swap did not go through: ${reason}`}</p>
          {/* An abort on chain still costs gas: "nothing lost" only if nothing was sent. */}
          {digest
            ? <p>Your {usd(amountUsd)} never left your wallet. Only the network fee was charged. <TxLink digest={digest} /></p>
            : <p>Nothing was sent, so nothing is lost.</p>}
          {back}
        </Outcome>
      );
    }
  }
}

export interface PlanProps {
  curve?: CurveResponse;               // missing without an error: loading
  error?: string;
  errorKind?: 'error' | 'unknown';     // unknown: there is no market
  blocked?: Blocked;
  scenario?: PlanScenario | null;      // null: still being calculated; missing: you sell first
  amountUsd: number;                   // after the slider stops: every value is a POST /api/swap
  open?: boolean;                      // a closed panel is hidden but alive: it holds the digest
  onClose?: () => void;
  old?: boolean;                       // older than SCREEN_STALE_MS: onRecheck replaces the purchase
  onRecheck?: () => void;
}

interface OrderProps extends PlanProps {
  token: Token;
  choice?: PlanId; onChoose?: (id: PlanId) => void;
  anyway?: boolean; onAnyway?: (anyway: boolean) => void;   // the plan is shown although no amount is safe
  limits: Limits; onLimits?: (limits: Limits) => void;
  locked?: boolean;                    // signing: the amount and the limits can't change
}
type BodyProps = OrderProps & { scenario: PlanScenario | null };

function DontBuy({ curve, scenario, token, amountUsd, blocked, old, onAnyway, onClose }: BodyProps & { curve: CurveResponse }) {
  const none = curve.iceHoldsUsd === null;
  return (
    <>
      <dl>
        <Row name="Buy">{token.symbol}</Row>
        <Row name="Pay">{usd(amountUsd)}</Row>
        <Row name="Comes back">{counted(comesBack(curve, { id: 'yours', usd: amountUsd, steps: 1 }, scenario))}</Row>
        <Over d={STROKE.cross} width="6px" />
      </dl>
      <Pen as="p" size="total" className="stamp">don’t buy it</Pen>
      <p>{none ? 'The ice does not hold even the smallest entry. We recommend no amount.' : 'No amount is safe here.'}</p>
      {blocked?.reason && <p>{blocked.reason}.</p>}
      <Button variant="primary" onClick={onClose}>Don’t buy, keep {usd(amountUsd)}</Button>
      {!none && !old && <button type="button" className="text" onClick={() => onAnyway?.(true)}>Buy anyway, with limits</button>}
    </>
  );
}

function PlanBody({ curve, scenario, token, amountUsd, choice, blocked, limits, locked, onLimits }: BodyProps) {
  const ice = curve?.iceHoldsUsd ?? null;
  const yours: PlanOption = { id: 'yours', usd: amountUsd, steps: 1 };
  const plan = (curve && chosenPlan(curve, amountUsd, choice)) ?? yours;
  const gesture = (c: CurveResponse) => {
    const known = scenario ?? SELL_FIRST;
    const back = comesBack(c, yours, known)?.usd ?? NaN;
    const first = known.tokens === 0;
    return iceOf(outcomeLevel(amountUsd, back, first ? back : returnedUsd(c, amountUsd), !first), true);
  };
  const lost = curve && atRisk(curve, yours, scenario);
  const struck = curve && plan.id !== 'yours' ? gesture(curve) : undefined;
  return (
    <>
      <dl>
        <Row name="Buy">{token.symbol}</Row>
        <Row name="Pay">
          {struck
            ? <><Struck state={struck} small>{usd(amountUsd)}</Struck> <Pen size="value">{plan.steps > 1 && `${plan.steps} x `}{usd(plan.usd)}</Pen></>
            : usd(amountUsd)}
        </Row>
        <Row name="At risk">
          {struck && lost?.usd != null && <><Struck state={struck} small>{risked(lost)}</Struck> </>}
          <Risk sum={curve ? atRisk(curve, plan, scenario) : undefined} />
        </Row>
        {GUARDS.map(([key, name, range]) => (
          <Row key={key} name={name}>
            <Step name={name} value={limits[key]} range={range} locked={locked} onChange={(value) => onLimits?.({ ...limits, [key]: value })} />
          </Row>
        ))}
      </dl>
      {curve
        ? <p>{blocked?.unknown ? 'Not everything is verified, so no amount is called safe.'
          : blocked || ice === null ? `No amount is safe here.${blocked?.reason ? ` ${blocked.reason}.` : ''}`
            : `Ice holds up to ${usdFloor(ice)}. Your ${usd(amountUsd)} ${amountUsd > ice ? 'is more than that.' : 'fits: no split needed.'}`}</p>
        : <p role="status">Loading trade plan…</p>}
    </>
  );
}

function Sizes({ curve, scenario, amountUsd, choice, blocked, locked, onChoose, onAnyway }: BodyProps & { curve: CurveResponse }) {
  const options = planOptions(curve, amountUsd);
  const chosen = chosenPlan(curve, amountUsd, choice);
  const split = splitPlan(curve, amountUsd);
  const skip = blocked && !blocked.unknown;
  if (options.length < 2 && !skip) return null;
  return (
    <>
      <div className="alts" role="group" aria-label="Size">
        {options.map((o) => (
          <span key={o.id}>
            <button type="button" className="text" aria-pressed={o.id === chosen?.id} disabled={locked} onClick={() => onChoose?.(o.id)}>
              {blocked && o.id === 'safe' ? 'Smaller size' : PLAN_NAMES[o.id](o)} {usd(o.usd)}
            </button>{' '}
            <Risk sum={atRisk(curve, o, scenario)} size="small" after=" at risk" />
          </span>
        ))}
        {skip && <button type="button" className="text" disabled={locked} onClick={() => onAnyway?.(false)}>Don’t buy</button>}
      </div>
      {split && (
        <p className="fine">
          In {split.steps} buys you save about {usdSmall(split.savingUsd)} if price recovers between steps.
          {!blocked && split.stepUsd > curve.iceHoldsUsd! && ' Each step is still above what the ice holds.'}
        </p>
      )}
    </>
  );
}

export function openSheet(doc: Document, heading: HTMLElement, close: () => void): () => void {
  const opener = doc.activeElement as HTMLElement | null;
  const onKey = (event: KeyboardEvent) => {
    // An open <dialog> closes on Escape by itself.
    if (event.key === 'Escape' && !doc.querySelector('dialog[open]')) close();
  };
  doc.addEventListener('keydown', onKey);
  heading.focus();
  return () => {
    doc.removeEventListener('keydown', onKey);
    opener?.focus();
  };
}

export function SwapPlan({ children, done, open = true, scenario = SELL_FIRST, ...rest }: OrderProps & { done?: boolean; children?: ReactNode }) {
  const plan: BodyProps = { ...rest, scenario };
  const { error, errorKind, blocked, anyway, limits, locked, old, onClose, onAnyway } = plan;
  const heading = useRef<HTMLHeadingElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (open) return openSheet(document, heading.current!, () => close.current?.());
  }, [open]);
  const curve = quotable(plan);
  const skip = curve !== null && !locked && dontBuy(curve, blocked, anyway);
  const insist = (on: boolean) => { heading.current?.focus(); onAnyway?.(on); };
  let body = <PlanBody {...plan} />;
  if (error !== undefined) body = <p role="status">{errorKind !== 'unknown' && 'Source error: '}{error}</p>;
  else if (plan.curve && !curve) body = <p role="status">No quotes for this token, so there is no plan.</p>;
  else if (skip) body = <DontBuy {...plan} curve={curve} onAnyway={insist} />;
  return (
    <aside className={cx('slip', old && 'old')} aria-label="Order" hidden={!open}>
      <h2 className="print-field" ref={heading} tabIndex={-1}>
        Order <button type="button" className="text print-base" onClick={onClose}>Close</button>
      </h2>
      {!done && body}
      {/* children stay in one place in every state: otherwise React unmounts the swap together with the digest. */}
      {children}
      {curve && !skip && !done && (
        <>
          <Sizes {...plan} curve={curve} onAnyway={insist} />
          <p>
            <b>If it goes wrong.</b> The shield cancels the whole trade if the price moves more than {limits.slippagePct}%, a pool fee
            is above {limits.maxPoolFeePct}% or {SWAP_DEADLINE_MS / 1000} seconds pass. Your money stays in your wallet, only the
            network fee is charged. It won’t protect you from people who sell later.
          </p>
        </>
      )}
      {curve && !done && (
        <p className="fine">
          {skip ? 'Comes back: what you get' : 'At risk: what you don’t get back'} {(scenario ?? SELL_FIRST).story}.
        </p>
      )}
    </aside>
  );
}

export function WalletList({ names, error, onPick }: { names: string[]; error?: string; onPick: (index: number) => void }) {
  return (
    <div className="examples">
      {names.map((name, index) => <Button key={name} size="sm" className="button" onClick={() => onPick(index)}>{name}</Button>)}
      {names.length === 0 && <p>No Sui wallet found in this browser.</p>}
      {error && <p role="status">Source error: {error}</p>}
    </div>
  );
}
