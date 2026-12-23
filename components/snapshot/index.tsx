// Карточка `/v/[id]` (SPEC §11.3): снимок из readCard, цифры не пересчитываются. Всё приходит аргументом.
import Link from 'next/link';
import type { CardSnapshot, Stamp } from '../../src/contracts';
import { CantSell, Figure, IceHolds, REASON_NAMES } from '../figures';
import { BADGES, ButtonLink, IceIcon, lossText, Notice, outcomeText, StampLabel, tokenHref, usd, utc } from '../ui';

/** Символ — недоверенный ввод и бывает пустым. */
export const symbolOf = (card: CardSnapshot) => card.symbol || 'Token';

/** Продать нельзя — «No way out» (DESIGN.md). Видно по главной причине: статусов проверок снимок не хранит. */
export const wordOf = ({ verdict }: CardSnapshot) =>
  verdict.level === 'broken' && verdict.reason.checkId === 'sellable' ? 'No way out' as const : undefined;

/** Главная сумма картинки, страницы и поста: очередь за связанными кошельками, нет её — «продаёшь первым», продать нельзя — $0. */
export function mainSum(card: CardSnapshot): { sumUsd: number; outcome?: keyof typeof WHEN } {
  if (wordOf(card)) return { sumUsd: 0 };
  return card.queueUsd === null ? { sumUsd: card.returnedUsd, outcome: 'you' } : { sumUsd: card.queueUsd, outcome: 'linked' };
}

const WHEN = { you: ' if price returns', linked: ' if linked wallets sell first' };

/** Одна фраза для поста и описания страницы. */
export function summary(card: CardSnapshot) {
  const { sumUsd, outcome } = mainSum(card);
  const word = wordOf(card) ?? BADGES[card.verdict.level].word;
  return `${symbolOf(card)}, ${usd(card.amountUsd)} in: ${word}. ${usd(sumUsd)} comes back${outcome ? WHEN[outcome] : ''}.`;
}

/** Причину пустой очереди снимок не хранит: называем все возможные, в том числе неудачную проверку кошельков. */
export const queueReason = ({ verdict }: CardSnapshot) => verdict.preliminary
  ? 'Linked wallets were not checked.'
  : 'Linked wallets were not found or could not be checked, or the price curve does not cover them.';

const postHref = (card: CardSnapshot, url: string) =>
  `https://x.com/intent/post?${new URLSearchParams({ text: summary(card), url })}`;

interface Props {
  card: CardSnapshot | null;   // null — карточки нет или срок вышел
  error?: string;              // хранилище не ответило
  url: string;                 // полный адрес страницы — для поста
}

export function Snapshot({ card, error, url }: Props) {
  if (error !== undefined) return <Notice kind="error" reason={error} />;
  if (!card) {
    return (
      <Notice kind="unknown" reason="Card not found. Cards are kept for 90 days.">
        <Link href="/">Check a token</Link>
      </Notice>
    );
  }
  // Все цифры карточки — с одной кривой (ADR-0023), её источник — lib/curve/build.ts.
  const stamp: Stamp = { source: 'Cetus Aggregator', at: card.pricesAt };
  const { level, reason, preliminary } = card.verdict;
  const word = wordOf(card);
  const { sumUsd, outcome } = mainSum(card);
  return (
    <>
      <h1>{symbolOf(card)}, {usd(card.amountUsd)} in</h1>
      <code>{card.coinType}</code>
      <div className={`verdict ${level === 'cracking' ? 'crack' : level}${word ? ' dead' : ''}`} role="status" aria-label="Verdict">
        <p className="state"><IceIcon tone={level} />{word ?? BADGES[level].word}</p>
        <p className="big">
          <b>{usd(sumUsd)}</b>
          <span className="beside"><span>comes back <strong>−{lossText(sumUsd, card.amountUsd)}%</strong></span></span>
        </p>
        <p className="fine">{outcome && <>{outcomeText(outcome)} · </>}<StampLabel stamp={stamp} /></p>
        <p className="why"><strong>{REASON_NAMES[reason.checkId]}:</strong> {reason.text}</p>
        {preliminary && <p className="stamp">Preliminary verdict: linked wallets were not checked.</p>}
      </div>
      <IceHolds iceHoldsUsd={card.iceHoldsUsd} stamp={stamp} unsellable={!!word} sellFirst={level !== 'solid'} />
      <Figure label="You keep if price returns" stamp={stamp}>
        {word ? <CantSell /> : <strong>{usd(card.returnedUsd)}</strong>}
        <p>If price returns to where it was before you bought</p>
      </Figure>
      <Figure label="You keep if linked wallets exit first" stamp={stamp}>
        {word ? <CantSell /> : card.queueUsd === null ? <Notice kind="unknown" reason={queueReason(card)} /> : <strong>{usd(card.queueUsd)}</strong>}
      </Figure>
      <p className="stamp">
        Snapshot from <time dateTime={card.createdAt}>{utc(card.createdAt)}</time> · Sui checkpoint {card.checkpoint} · prices
        from <time dateTime={card.pricesAt}>{utc(card.pricesAt)}</time>. The numbers do not update.
      </p>
      <div className="examples">
        <ButtonLink primary href={postHref(card, url)} target="_blank" rel="noreferrer">Post on X</ButtonLink>
        <ButtonLink href={`/v/${card.id}/opengraph-image`} download={`thinice-${card.id}.png`}>Save image</ButtonLink>
        <ButtonLink href={tokenHref(card.coinType, card.amountUsd)}>Check again</ButtonLink>
      </div>
    </>
  );
}
