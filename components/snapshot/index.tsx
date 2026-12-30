// The card stores its numbers, they are never recalculated.
import { CRACKING_LOSS_PCT } from '../../lib/thresholds.ts';
import type { CardSnapshot } from '../../src/contracts';
import { REASON_NAMES } from '../figures';
import { Button } from '../ink/forms.tsx';
import { type Ice, iceOf } from '../ink/pen.ts';
import { Verdict } from '../ink/text.tsx';
import { outcomeLevel } from '../token-screen/model';
import { SUPPLY } from '../token-screen/scenario';
import { BADGES, day, outcomeText, tokenHref, typeParts, usd, usdFloor, usdSmall } from '../ui';

/**
 * The symbol is untrusted: it can be empty or of any length, and the text with it
 * goes into the post and a response header.
 */
export const symbolOf = ({ symbol }: CardSnapshot) => (symbol.length > 40 ? `${symbol.slice(0, 40)}…` : symbol || 'Token');

/** The card doesn't store check statuses. */
const unsellable = ({ verdict }: CardSnapshot) => verdict.level === 'broken' && verdict.reason.checkId === 'sellable';
export const wordOf = (card: CardSnapshot) => (unsellable(card) ? 'No way out' : BADGES[card.verdict.level].word);

export function mainSum(card: CardSnapshot): { sumUsd: number; outcome?: 'you' | 'linked' | typeof SUPPLY; state: Ice } {
  if (unsellable(card)) return { sumUsd: 0, state: 'through' };
  if (card.supplyUsd !== undefined) {
    return { sumUsd: card.supplyUsd, outcome: SUPPLY, state: iceOf(outcomeLevel(card.amountUsd, card.supplyUsd, card.returnedUsd, true), card.verdict.level !== 'solid') };
  }
  const linked = card.queueUsd !== null && usdSmall(card.queueUsd) !== usdSmall(card.returnedUsd);
  const outcome = linked ? 'linked' : 'you';
  const sumUsd = linked ? card.queueUsd! : card.returnedUsd;
  return { sumUsd, outcome, state: iceOf(outcomeLevel(card.amountUsd, sumUsd, card.returnedUsd, linked), card.verdict.level !== 'solid') };
}

/** With the link it fits into a post on X. */
export function summary(card: CardSnapshot) {
  const { sumUsd, outcome } = mainSum(card);
  return `${symbolOf(card)}, ${usd(card.amountUsd)} in: ${wordOf(card)}. ${usdSmall(sumUsd)} comes back${outcome ? condition(card) : ''}.`;
}

export function condition(card: CardSnapshot) {
  const { outcome } = mainSum(card);
  return outcome ? outcomeText(outcome).replace(/^If/, ' if') : ' because sales are blocked';
}

export const reasonText = ({ verdict }: CardSnapshot) => `${verdict.reason.text.replace(/\.$/, '')}.`;
export const preliminaryText = ({ verdict }: CardSnapshot) => (verdict.preliminary ? ' Preliminary verdict: linked wallets were not checked.' : '');
const namedReason = (card: CardSnapshot) => {
  const { checkId } = card.verdict.reason;
  return `${checkId === 'queue' ? '' : `${REASON_NAMES[checkId]}: `}${reasonText(card)}${preliminaryText(card)}`;
};

export interface Figure { label: string; value: string; note?: string }
export const BEFORE = 'To where it was before you bought';
/** Without `safe`, `iceHoldsUsd` is valid. */
function iceHolds({ safe, iceHoldsUsd }: CardSnapshot): Omit<Figure, 'label'> {
  if (safe) return { value: safe === 'none' ? 'No amount is safe' : 'Not checked' };
  if (iceHoldsUsd === null) return { value: 'Ice doesn’t hold', note: 'Even the smallest entry loses too much if price returns.' };
  // The limit doesn't include other people's sales.
  return { value: usdFloor(iceHoldsUsd), note: `The most you can put in and lose ${CRACKING_LOSS_PCT}% or less if you sell first` };
}

export function figures(card: CardSnapshot): Figure[] {
  const { queueUsd, verdict } = card;
  const labels = ['Ice holds up to', 'You keep if price returns', 'You keep if linked wallets sell first'] as const;
  if (unsellable(card)) return labels.map((label) => ({ label, value: 'Can’t be sold' }));
  return [
    { label: labels[0], ...iceHolds(card) },
    { label: labels[1], value: usdSmall(card.returnedUsd), note: BEFORE },
    // The card doesn't store why the queue is empty, so every possible reason is named.
    queueUsd !== null ? { label: labels[2], value: usdSmall(queueUsd) } : {
      label: labels[2], value: 'Not checked', note: verdict.preliminary ? 'Linked wallets were not checked.'
        : 'Linked wallets were not found or could not be checked, or the price curve does not cover them.',
    },
  ];
}

const postHref = (card: CardSnapshot, url: string) =>
  `https://x.com/intent/post?${new URLSearchParams({ text: summary(card), url })}`;

interface Props {
  card: CardSnapshot | null;   // null: no such card, or it has expired
  error?: string;
  url: string;
}

export function Snapshot({ card, error, url }: Props) {
  if (error !== undefined) return <Verdict title="This card" say="no answer" reason={<span role="status">{error}</span>} />;
  if (!card) {
    return (
      <>
        <Verdict title="This card" say="not found" reason="Cards are kept for 90 days. The link may also be incomplete." />
        <div className="btns after"><Button variant="primary" href="/check">Check a token</Button></div>
      </>
    );
  }
  const { sumUsd, state } = mainSum(card);
  const symbol = symbolOf(card);
  return (
    <>
      <Verdict title={<>Buying <span className="lost-name">{symbol}</span><br />for</>} amount={card.amountUsd} back={sumUsd} state={state}
        long={symbol.length > 7} reason={`${condition(card).trim()}.`} />
      <p className="level print-text" role="status" aria-label="Verdict"><b>{wordOf(card)}.</b> {namedReason(card)}</p>
      <dl className="figures">
        {figures(card).map(({ label, value, note }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="print-field">{value}</dd>
            {note && <dd className="fine">{note}</dd>}
          </div>
        ))}
      </dl>
      <p className="fine lost-name">
        Snapshot from <time dateTime={card.createdAt}>{day(card.createdAt)}</time>. The numbers do not update.<br />
        <code>{typeParts(card.coinType)}</code>
      </p>
      <div className="btns after">
        <Button variant="primary" href={postHref(card, url)} target="_blank" rel="noreferrer">Post on X</Button>
        <Button href={`/v/${card.id}/opengraph-image`} prefetch={false} download={`thinice-${card.id}.png`}>Save image</Button>
        <Button href={tokenHref(card.coinType, card.amountUsd)} prefetch={false}>Check again</Button>
      </div>
    </>
  );
}
