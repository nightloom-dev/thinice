// Боковая панель «Buy plan» (SPEC §7.1, §7.2; DESIGN.md «План покупки»): только аргументы, без сети и кошелька.
import { useEffect, useRef, type ReactNode } from 'react';
import type { CurveResponse, SwapInput } from '../../src/contracts';
import { returnedUsd, splitPlan } from '../../lib/curve';
import {
  MAX_POOL_FEE_PCT, MAX_POOL_FEE_RANGE_PCT, SLIPPAGE_PCT, SLIPPAGE_RANGE_PCT, SWAP_DEADLINE_MS,
} from '../../lib/thresholds';
import type { noSafeAmount } from '../slider';
import { Badge, Button, Notice, Skeleton, StampLabel, usdCents as usd, usdFloor, usdSmall } from '../ui';
import type { Quote, SwapState } from './send';

export interface Token { symbol: string; decimals: number | null }

/** Пределы щита (SPEC §7.2): выбираются ползунками, уходят в /api/swap. */
export type Limits = Required<Pick<SwapInput, 'slippagePct' | 'maxPoolFeePct'>>;
export const DEFAULT_LIMITS: Limits = { slippagePct: SLIPPAGE_PCT, maxPoolFeePct: MAX_POOL_FEE_PCT };
const GUARDS = [
  ['slippagePct', 'Price can move at most', SLIPPAGE_RANGE_PCT],
  ['maxPoolFeePct', 'Pool fee can be at most', MAX_POOL_FEE_RANGE_PCT],
] as const;

const floorCents = (n: number) => Math.floor(n * 100) / 100;

/** Сколько подписывать по умолчанию: A, а при A > N — один шаг, но не больше N. null: безопасной суммы нет. */
export function swapAmountUsd(curve: CurveResponse, amountUsd: number): number | null {
  const ice = curve.iceHoldsUsd;
  if (ice === null) return null;
  const step = splitPlan(curve, amountUsd)?.stepUsd ?? amountUsd;
  return floorCents(Math.min(step, ice));
}

export type PlanId = 'yours' | 'safe' | 'split';
export interface PlanOption { id: PlanId; usd: number; steps: number }   // usd — сумма одной подписи

/** Варианты размера. Пусто: лёд не держит даже малый вход, сумму не предлагаем. */
export function planOptions(curve: CurveResponse, amountUsd: number): PlanOption[] {
  const ice = curve.iceHoldsUsd;
  if (ice === null) return [];
  const options: PlanOption[] = [{ id: 'yours', usd: floorCents(amountUsd), steps: 1 }];
  if (amountUsd > ice) options.push({ id: 'safe', usd: floorCents(ice), steps: 1 });
  const split = splitPlan(curve, amountUsd);
  if (split) options.push({ id: 'split', usd: floorCents(split.stepUsd), steps: split.steps });
  return options;
}

/** Выбор пользователя, пока такой вариант есть; иначе вариант с суммой по умолчанию. */
export function chosenPlan(curve: CurveResponse, amountUsd: number, choice?: PlanId): PlanOption | undefined {
  const options = planOptions(curve, amountUsd);
  const usdByDefault = swapAmountUsd(curve, amountUsd);
  return options.find((o) => o.id === choice)
    // С конца: при равных суммах (шаг = N) это разбиение.
    ?? [...options].reverse().find((o) => o.usd === usdByDefault);
}

const STEP_WORDS: Record<number, string> = { 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five' };
const PLAN_NAMES: Record<PlanId, (o: PlanOption) => string> = {
  yours: () => 'Your size',
  safe: () => 'Safe size',   // причина без суммы отменяет это имя: 'Smaller size'
  split: (o) => `${STEP_WORDS[o.steps]} buys of`,
};

interface PlansProps {
  curve: CurveResponse; amountUsd: number; choice?: PlanId; locked?: boolean; onChoose?: (id: PlanId) => void
  blocked?: ReturnType<typeof noSafeAmount>;   // безопасной суммы нет: варианты остаются, но безопасными не называются
}

function Plans({ curve, amountUsd, choice, locked, blocked, onChoose }: PlansProps) {
  const ice = curve.iceHoldsUsd;
  if (ice === null) {
    return (
      <div className="notice">
        <Badge kind="broken" />
        <p>The ice does not hold even the smallest entry. We recommend no amount.</p>
      </div>
    );
  }
  const split = splitPlan(curve, amountUsd);
  const chosen = chosenPlan(curve, amountUsd, choice);
  return (
    <>
      {!blocked
        ? <p className="lead"><Badge kind={amountUsd > ice ? 'cracking' : 'solid'} /> <strong>Ice holds up to {usdFloor(ice)}</strong></p>
        : blocked.unknown
          // Без значка: слово уровня говорит только вердикт экрана.
          ? <p className="lead"><strong>Not everything is verified, so no amount is called safe.</strong></p>
          : <p className="lead"><strong>No amount is safe here</strong></p>}
      <fieldset className="plans" disabled={locked}>
        <legend className="sr">Size</legend>
        {planOptions(curve, amountUsd).map((o) => {
          const each = returnedUsd(curve, o.usd);
          return (
            <label key={o.id} className={o.id === chosen?.id ? 'on' : undefined}>
              <input type="radio" name="plan" checked={o.id === chosen?.id} onChange={() => onChoose?.(o.id)} />
              <span>
                <b>{blocked && o.id === 'safe' ? 'Smaller size' : PLAN_NAMES[o.id](o)} {usd(o.usd)}</b>
                {o.id === 'split' && split && (
                  <small>
                    You save about {usd(split.savingUsd)} if price recovers between steps.
                    {!blocked && split.stepUsd > ice && ' Each step is still above what the ice holds.'}
                  </small>
                )}
              </span>
              <em>{each === null ? 'unknown' : `−${usdSmall(Math.max(0, o.steps * (o.usd - each)))}`}<small> at risk</small></em>
            </label>
          );
        })}
      </fieldset>
      {!split && !blocked && amountUsd <= ice && <p>Your {usd(amountUsd)} fits: no split needed.</p>}
      <p className="fine">At risk: what you don’t get back if price returns to where it was before you bought.</p>
    </>
  );
}

function tokens(raw: string, { symbol, decimals }: Token) {
  if (decimals === null) return `${raw} smallest units of ${symbol}`;
  return `${(Number(raw) / 10 ** decimals).toLocaleString('en-US', { maximumSignificantDigits: 6 })} ${symbol}`;
}

function QuoteDetails({ quote, token }: { quote: Quote; token: Token }) {
  return (
    <>
      <p className="fine">Cancels if you’d get less than {tokens(quote.minOut, token)}.</p>
      <p>You get about {tokens(quote.expectedOut, token)}, at least {tokens(quote.minOut, token)}.</p>
      <p className="route">
        <span>Route</span>
        <span>{quote.route.map((hop) => `${hop.dex} (pool fee ${hop.feePct}%)`).join(', ')}</span>
      </p>
      <StampLabel stamp={{ source: 'Swap simulation', at: quote.quotedAt }} />
    </>
  );
}

function TxLink({ digest }: { digest: string }) {
  return (
    <a href={`https://suiscan.xyz/mainnet/tx/${encodeURIComponent(digest)}`} target="_blank" rel="noreferrer">
      {digest}
    </a>
  );
}

/** Что вышло за предел и каким он был: больше сеть в отказе не сообщает. */
function heldText(
  { limit, minOut }: NonNullable<Extract<SwapState, { status: 'failed' }>['held']>,
  { slippagePct, maxPoolFeePct }: Limits, token: Token,
) {
  if (limit === 'price') {
    return `The price moved more than ${slippagePct}%: you would have got less than ${tokens(minOut, token)}.`;
  }
  if (limit === 'fee') return `A pool fee was above your limit of ${maxPoolFeePct}%.`;
  return `The trade did not run within ${SWAP_DEADLINE_MS / 1000} seconds.`;
}

interface SwapProps {
  state: SwapState; token: Token; amountUsd: number;
  limits: Limits;                          // с которыми собрана котировка: их называет отказ сети
  pending?: boolean;                       // пределы на ползунках ещё не дошли до котировки
  onSign: () => void; onRetry: () => void;
}

export function SwapStep({ state, token, amountUsd, limits, pending, onSign, onRetry }: SwapProps) {
  const retry = <Button onClick={onRetry}>Get a new quote</Button>;
  switch (state.status) {
    case 'building':
      return <Skeleton label="swap quote" />;
    case 'error':
      return <Notice kind="error" reason={state.reason}>{retry}</Notice>;
    case 'refused':
      return (
        <div className="notice" role="status">
          <Badge kind="danger" />
          <p>We do not ask you to sign: {state.reason}</p>
          {retry}
        </div>
      );
    case 'ready':
    case 'signing':
      return (
        <div className="notice">
          {state.status === 'ready' && state.refreshed && (
            <p role="status">The quote was older than 15 seconds. Check the new numbers and sign again.</p>
          )}
          <QuoteDetails quote={state.quote} token={token} />
          <button type="button" className="fill" disabled={pending || state.status === 'signing'} onClick={onSign}>
            Buy for {usd(amountUsd)} with a shield
          </button>
        </div>
      );
    case 'sent':
      return (
        <div className="notice" role="status">
          <header className="win"><h2>Trade went through</h2></header>
          <p>Transaction: <TxLink digest={state.digest} /></p>
          {retry}
        </div>
      );
    case 'unknown':
      return (
        <div className="notice" role="status">
          <Badge kind="unknown" />
          <p>We could not confirm the swap: {state.reason}. It may have been sent.</p>
          <p>Check this transaction before you get a new quote: <TxLink digest={state.digest} /></p>
          {retry}
        </div>
      );
    case 'failed':
      if (state.held) {
        return (
          <div className="notice" role="status">
            <header className="guard"><h2>The shield held</h2></header>
            <p>{heldText(state.held, limits, token)} Only the network fee was charged.</p>
            {state.digest && <p>Transaction: <TxLink digest={state.digest} /></p>}
            {retry}
          </div>
        );
      }
      return (
        <div className="notice" role="status">
          <Badge kind="danger" />
          <p>The swap did not go through: {state.reason}</p>
          {state.digest && <p>Transaction: <TxLink digest={state.digest} /></p>}
          {retry}
        </div>
      );
  }
}

export interface PlanProps {
  curve?: CurveResponse;               // нет ни кривой, ни ошибки — загрузка
  error?: string;                      // источник не ответил
  errorKind?: 'error' | 'unknown';     // unknown — рынка нет
  blocked?: PlansProps['blocked'];
  amountUsd: number;                   // для свопа — после остановки ползунка (AC-4): каждое значение — POST /api/swap
  open?: boolean;                      // закрытая панель скрыта, но живёт: в ней digest
  onClose?: () => void;
}

type ChoiceProps = Pick<PlansProps, 'choice' | 'locked' | 'onChoose'>
  & { limits: Limits; onLimits?: (limits: Limits) => void };

function PlanBody({ curve, error, errorKind = 'error', limits, onLimits, ...plans }: PlanProps & ChoiceProps) {
  if (error !== undefined) return <Notice kind={errorKind} reason={error} />;
  if (!curve) return <Skeleton label="trade plan" />;
  if (curve.buy.length === 0 || curve.sell.length === 0) {
    return <Notice kind="unknown" reason="No quotes for this token, so there is no plan." />;
  }
  return (
    <>
      <Plans curve={curve} {...plans} />
      <p className="fine"><StampLabel stamp={curve.stamp} /></p>
      <fieldset className="guards" disabled={plans.locked}>
        <legend>Shield</legend>
        {GUARDS.map(([key, name, range]) => (
          <label key={key}>
            {name} <b>{limits[key]}%</b>
            <input type="range" {...range} value={limits[key]} aria-valuetext={`${limits[key]}%`}
              onChange={(event) => onLimits?.({ ...limits, [key]: Number(event.target.value) })} />
          </label>
        ))}
      </fieldset>
    </>
  );
}

/** Открытая панель: фокус на заголовок, Escape закрывает; после закрытия фокус — на кнопку, которая открыла. */
export function openSheet(doc: Document, heading: HTMLElement, close: () => void): () => void {
  const opener = doc.activeElement as HTMLElement | null;
  const onKey = (event: KeyboardEvent) => {
    // Открытый <dialog> закрывается по Escape сам.
    if (event.key === 'Escape' && !doc.querySelector('dialog[open]')) close();
  };
  doc.addEventListener('keydown', onKey);
  heading.focus();
  return () => {
    doc.removeEventListener('keydown', onKey);
    opener?.focus();
  };
}

/** `children` — кошелёк и подпись: всё выше них видно без кошелька. */
export function SwapPlan({ children, open = true, onClose, ...body }: PlanProps & ChoiceProps & { children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (open) return openSheet(document, heading.current!, () => close.current?.());
  }, [open]);
  return (
    <aside className="fix" aria-label="Buy plan" hidden={!open}>
      <header>
        <h2 ref={heading} tabIndex={-1}>Buy plan</h2>
        <button type="button" className="x" aria-label="Close" onClick={onClose}>×</button>
      </header>
      <PlanBody {...body} />
      {/* Место children одно во всех состояниях: иначе React размонтирует своп вместе с digest. */}
      {children}
      <p className="fine">The shield works at the moment you buy. It won’t protect you from people who sell later.</p>
    </aside>
  );
}

/** Выпадающий список кошельков; ошибка подключения — в нём же, чтобы панель не росла. */
export function WalletList({ names, error, onPick }: { names: string[]; error?: string; onPick: (index: number) => void }) {
  return (
    <div className="examples">
      {names.map((name, index) => <Button key={name} onClick={() => onPick(index)}>{name}</Button>)}
      {names.length === 0 && <p>No Sui wallet found in this browser.</p>}
      {error && <Notice kind="error" reason={error} />}
    </div>
  );
}
