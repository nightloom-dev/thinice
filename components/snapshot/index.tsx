// The card stores its numbers, they are never recalculated.
import { CRACKING_LOSS_PCT } from '../../lib/thresholds.ts';
import type { CardSnapshot } from '../../src/contracts';
import { REASON_NAMES } from '../figures';
import { Button } from '../ink/forms.tsx';
import { type Ice, iceOf } from '../ink/pen.ts';
import { OneLine, Verdict } from '../ink/text.tsx';
import { Blank, phraseMs } from '../ink/wait.tsx';
import { Writing } from '../ink/writing.tsx';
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

const inLine = (outcome: Parameters<typeof outcomeText>[0]) => outcomeText(outcome).replace(/^If/, 'if');
export function condition(card: CardSnapshot) {
  const { outcome } = mainSum(card);
  return ` ${outcome ? inLine(outcome) : 'because sales are blocked'}`;
}

export const reasonText = ({ verdict }: CardSnapshot) => `${verdict.reason.text.replace(/\.$/, '')}.`;
export const preliminaryText = ({ verdict }: CardSnapshot) => (verdict.preliminary ? ' Preliminary verdict: linked wallets were not checked.' : '');
const namedReason = (card: CardSnapshot) => {
  const { checkId } = card.verdict.reason;
  return `${checkId === 'queue' ? '' : `${REASON_NAMES[checkId]}: `}${reasonText(card)}${preliminaryText(card)}`;
};

export interface Figure { label: string; value: string; note?: string }
const LABELS = ['Ice holds up to', 'You keep if price returns', 'You keep if linked wallets sell first'] as const;
const LIMIT = `The most you can put in and lose ${CRACKING_LOSS_PCT}% or less if you sell first`;
export const BEFORE = 'To where it was before you bought';
/** Without `safe`, `iceHoldsUsd` is valid. */
function iceHolds({ safe, iceHoldsUsd }: CardSnapshot): Omit<Figure, 'label'> {
  if (safe) return { value: safe === 'none' ? 'No amount is safe' : 'Not checked' };
  if (iceHoldsUsd === null) return { value: 'Ice doesn’t hold', note: 'Even the smallest entry loses too much if price returns.' };
  // The limit doesn't include other people's sales.
  return { value: usdFloor(iceHoldsUsd), note: LIMIT };
}

export function figures(card: CardSnapshot): Figure[] {
  const { queueUsd, verdict } = card;
  if (unsellable(card)) return LABELS.map((label) => ({ label, value: 'Can’t be sold' }));
  return [
    { label: LABELS[0], ...iceHolds(card) },
    { label: LABELS[1], value: usdSmall(card.returnedUsd), note: BEFORE },
    // The card doesn't store why the queue is empty, so every possible reason is named.
    queueUsd !== null ? { label: LABELS[2], value: usdSmall(queueUsd) } : {
      label: LABELS[2], value: 'Not checked', note: verdict.preliminary ? 'Linked wallets were not checked.'
        : 'Linked wallets were not found or could not be checked, or the price curve does not cover them.',
    },
  ];
}

const postHref = (card: CardSnapshot, url: string) =>
  `https://x.com/intent/post?${new URLSearchParams({ text: summary(card), url })}`;

const someCoin = `0x${'0'.repeat(64)}::coin::COIN`;
/** The page of a card while it is being read: the same page with empty lines. */
export function EmptySnapshot() {
  return (
    <>
      <Writing answer="reading the card" waits keep cssMs={phraseMs}>
        <Verdict title={<>Buying <Blank /></>} wait={{ say: 'reading the card', line: { usual: [1], got: 0 } }}
          reason={`${inLine(null)}.`} room={`−50% ${inLine('linked')}.`} />
      </Writing>
      <p className="level print-text" />
      <dl className="figures" aria-hidden="true">
        {[LIMIT, BEFORE, ''].map((note, i) => (
          <div key={note}><dt>{LABELS[i]}</dt><dd className="print-field"><Blank /></dd>{note && <dd className="fine">{note}</dd>}</div>
        ))}
      </dl>
      {/* The space of what comes last, so the foot of the page stays where it is. */}
      <div className="held" aria-hidden="true">
        <p className="fine lost-name">Snapshot from <time>{day(new Date(0).toISOString())}</time>. The numbers do not update.<br /><code>{typeParts(someCoin)}</code></p>
        <div className="btns after"><Button variant="primary">Post on X</Button><Button>Save image</Button><Button>Check again</Button></div>
      </div>
    </>
  );
}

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
      <Verdict title={<OneLine text={`Buying ${symbol}`} />} amount={card.amountUsd} back={sumUsd} state={state} reason={`${condition(card).trim()}.`} />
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
