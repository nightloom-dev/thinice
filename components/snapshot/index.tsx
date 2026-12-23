// Карточка `/v/[id]` (SPEC §11.3): снимок из readCard, цифры не пересчитываются. Всё приходит аргументом.
import Link from 'next/link';
import type { CardSnapshot, Stamp } from '../../src/contracts';
import { Figure, IceHolds, VerdictPhrase } from '../figures';
import { BADGES, ButtonLink, Card, Notice, tokenHref, usd, utc } from '../ui';

/** Символ — недоверенный ввод и бывает пустым. */
export const symbolOf = (card: CardSnapshot) => card.symbol || 'Token';

/** Продать нельзя — «No way out» (DESIGN.md). Видно по главной причине: статусов проверок снимок не хранит. */
export const wordOf = ({ verdict }: CardSnapshot) =>
  verdict.level === 'broken' && verdict.reason.checkId === 'sellable' ? 'No way out' as const : undefined;

/** Одна фраза для поста и описания страницы. */
export const summary = (card: CardSnapshot) =>
  `${symbolOf(card)}, ${usd(card.amountUsd)} in: ${wordOf(card) ?? BADGES[card.verdict.level].word}. You keep ${usd(card.returnedUsd)} if price returns.`;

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
  return (
    <>
      <h1>{symbolOf(card)}, {usd(card.amountUsd)} in</h1>
      <code>{card.coinType}</code>
      <VerdictPhrase verdict={card.verdict} checking={false} word={wordOf(card)} />
      <Card title="Exit at the time of the card">
        <IceHolds iceHoldsUsd={card.iceHoldsUsd} stamp={stamp} />
        <Figure label="You keep if price returns" stamp={stamp}>
          <strong>{usd(card.returnedUsd)}</strong>
          <p>If price returns to where it was before you bought</p>
        </Figure>
        <Figure label="You keep if linked wallets exit first" stamp={stamp}>
          {card.queueUsd === null ? <Notice kind="unknown" reason={queueReason(card)} /> : <strong>{usd(card.queueUsd)}</strong>}
        </Figure>
      </Card>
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
