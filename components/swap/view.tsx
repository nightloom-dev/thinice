// Разметка «Fix this trade» (SPEC §7.1, §7.2, §12): только аргументы, без сети и кошелька.
import type { ReactNode } from 'react';
import type { CurveResponse } from '../../src/contracts';
import { splitPlan } from '../../lib/curve';
import { MAX_POOL_FEE_PCT, SLIPPAGE_PCT } from '../../lib/thresholds';
import { Badge, Button, Card, Notice, Skeleton, StampLabel, usdCents as usd, usdFloor } from '../ui';
import type { Quote, SwapState } from './send';

export interface Token { symbol: string; decimals: number | null }

/** Сколько подписывать за раз: A, а при A > N — один шаг, но не больше N. null: безопасной суммы нет. */
export function swapAmountUsd(curve: CurveResponse, amountUsd: number): number | null {
  const ice = curve.iceHoldsUsd;
  if (ice === null) return null;
  const step = splitPlan(curve, amountUsd)?.stepUsd ?? amountUsd;
  return Math.floor(Math.min(step, ice) * 100) / 100;
}

function Plan({ curve, amountUsd }: { curve: CurveResponse; amountUsd: number }) {
  const ice = curve.iceHoldsUsd;
  if (ice === null) {
    return (
      <div className="notice">
        <Badge kind="broken" />
        <p>The ice does not hold even the smallest entry. We recommend no amount.</p>
      </div>
    );
  }
  const plan = splitPlan(curve, amountUsd);
  return (
    <div className="notice">
      <Badge kind={amountUsd > ice ? 'cracking' : 'solid'} />
      <p><strong>Ice holds up to {usdFloor(ice)}</strong></p>
      {plan ? (
        <p>
          Split {usd(amountUsd)} into {plan.steps} steps of {usd(plan.stepUsd)}: you save about{' '}
          {usd(plan.savingUsd)} if price recovers between steps.
          {plan.stepUsd > ice && ' Each step is still above what the ice holds.'}
        </p>
      ) : (
        amountUsd <= ice && <p>Your {usd(amountUsd)} fits: no split needed.</p>
      )}
    </div>
  );
}

function tokens(raw: string, { symbol, decimals }: Token) {
  if (decimals === null) return `${raw} smallest units of ${symbol}`;
  return `${(Number(raw) / 10 ** decimals).toLocaleString('en-US', { maximumSignificantDigits: 6 })} ${symbol}`;
}

function QuoteDetails({ quote, token }: { quote: Quote; token: Token }) {
  return (
    <>
      <p>You get about {tokens(quote.expectedOut, token)}, at least {tokens(quote.minOut, token)}.</p>
      <p>Route: {quote.route.map((hop) => `${hop.dex} (pool fee ${hop.feePct}%)`).join(', ')}</p>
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

interface SwapProps { state: SwapState; token: Token; amountUsd: number; onSign: () => void; onRetry: () => void }

export function SwapStep({ state, token, amountUsd, onSign, onRetry }: SwapProps) {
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
          <Button primary disabled={state.status === 'signing'} onClick={onSign}>Sign swap of {usd(amountUsd)}</Button>
        </div>
      );
    case 'sent':
      return (
        <div className="notice" role="status">
          <Badge kind="ok" />
          <p>Swap sent. Transaction: <TxLink digest={state.digest} /></p>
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
  amountUsd: number;                   // для свопа — после остановки ползунка (AC-4): каждое значение — POST /api/swap
}

function PlanBody({ curve, error, errorKind = 'error', amountUsd }: PlanProps) {
  if (error !== undefined) return <Notice kind={errorKind} reason={error} />;
  if (!curve) return <Skeleton label="trade plan" />;
  if (curve.buy.length === 0 || curve.sell.length === 0) {
    return <Notice kind="unknown" reason="No quotes for this token, so there is no plan." />;
  }
  return (
    <>
      <Plan curve={curve} amountUsd={amountUsd} />
      <p>Slippage: {SLIPPAGE_PCT}% · Pool fee cap: {MAX_POOL_FEE_PCT}%</p>
    </>
  );
}

/** `children` — кошелёк и подпись: всё выше них видно без кошелька. */
export function SwapPlan({ curve, error, errorKind, amountUsd, children }: PlanProps & { children?: ReactNode }) {
  return (
    <Card title="Fix this trade" stamp={error === undefined ? curve?.stamp : undefined}>
      <PlanBody curve={curve} error={error} errorKind={errorKind} amountUsd={amountUsd} />
      {/* Место children одно во всех состояниях: иначе React размонтирует своп вместе с digest. */}
      {children}
    </Card>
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
