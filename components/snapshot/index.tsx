// Карточка `/v/[id]` (SPEC §11.3): снимок из readCard, цифры не пересчитываются. Всё приходит аргументом.
import { CRACKING_LOSS_PCT } from '../../lib/thresholds.ts';
import type { CardSnapshot, Stamp } from '../../src/contracts';
import { REASON_NAMES } from '../figures';
import { Button } from '../ink/forms.tsx';
import { type Ice, iceOf } from '../ink/pen.ts';
import { Verdict } from '../ink/text.tsx';
import { outcomeLevel } from '../token-screen/model';
import { BADGES, DOT, outcomeText, StampLabel, tokenHref, typeParts, usd, usdFloor, utc } from '../ui';

/** Символ — недоверенный ввод: бывает пустым и любой длины, а текст с ним уходит в пост и в заголовок ответа. */
export const symbolOf = ({ symbol }: CardSnapshot) => (symbol.length > 40 ? `${symbol.slice(0, 40)}…` : symbol || 'Token');

/** Продать нельзя. Видно по главной причине: статусов проверок снимок не хранит. */
const unsellable = ({ verdict }: CardSnapshot) => verdict.level === 'broken' && verdict.reason.checkId === 'sellable';
export const wordOf = (card: CardSnapshot) => (unsellable(card) ? 'No way out' : BADGES[card.verdict.level].word);

/** Главная сумма картинки, страницы и поста: очередь за связанными кошельками, нет её — «продаёшь первым», продать нельзя — $0. */
export function mainSum(card: CardSnapshot): { sumUsd: number; outcome?: 'you' | 'linked'; state: Ice } {
  if (unsellable(card)) return { sumUsd: 0, state: 'through' };
  const outcome = card.queueUsd === null ? 'you' : 'linked';
  const sumUsd = card.queueUsd ?? card.returnedUsd;
  // Жест — как на экране токена.
  return { sumUsd, outcome, state: iceOf(outcomeLevel(card.amountUsd, sumUsd, card.returnedUsd, outcome === 'linked'), card.verdict.level !== 'solid') };
}

/** Одна фраза для поста и описания страницы. Условие цены — полное (SPEC §2); вместе со ссылкой помещается в пост X. */
export function summary(card: CardSnapshot) {
  const { sumUsd, outcome } = mainSum(card);
  return `${symbolOf(card)}, ${usd(card.amountUsd)} in: ${wordOf(card)}. ${usd(sumUsd)} comes back${outcome ? condition(card) : ''}.`;
}

/** Условие главной суммы сразу за процентом. */
export function condition(card: CardSnapshot) {
  const { outcome } = mainSum(card);
  return outcome ? outcomeText(outcome).replace(/^If/, ' if') : ' because sales are blocked';
}

/** Причина вердикта одним предложением. */
export const reasonText = ({ verdict }: CardSnapshot) => `${verdict.reason.text.replace(/\.$/, '')}.`;
export const preliminaryText = ({ verdict }: CardSnapshot) => (verdict.preliminary ? ' Preliminary verdict: linked wallets were not checked.' : '');
/** Причина с именем проверки. «Exit queue» — наше внутреннее имя: фраза про очередь понятна и без него. */
const namedReason = (card: CardSnapshot) => {
  const { checkId } = card.verdict.reason;
  return `${checkId === 'queue' ? '' : `${REASON_NAMES[checkId]}: `}${reasonText(card)}${preliminaryText(card)}`;
};

export interface Figure { label: string; value: string; note?: string }
/** Куда возвращается цена: сноска к «You keep if price returns». */
export const BEFORE = 'To where it was before you bought';
/** Предел входа. Есть ли безопасная сумма, решил сервер (`safe`, ADR-0035); поля нет — верно `iceHoldsUsd`. */
function iceHolds({ safe, iceHoldsUsd }: CardSnapshot): Omit<Figure, 'label'> {
  if (safe) return { value: safe === 'none' ? 'No amount is safe' : 'Not checked' };
  if (iceHoldsUsd === null) return { value: 'Ice doesn’t hold', note: 'Even the smallest entry loses too much if price returns.' };
  // Порог не знает о чужих продажах: условие «if you sell first» — в сноске.
  return { value: usdFloor(iceHoldsUsd), note: `The most you can put in and lose ${CRACKING_LOSS_PCT}% or less if you sell first` };
}

/** Три цифры SPEC §11.3, одни на странице и картинке. Продать нельзя — сумм выхода и предела входа нет. */
export function figures(card: CardSnapshot): Figure[] {
  const { queueUsd, verdict } = card;
  const labels = ['Ice holds up to', 'You keep if price returns', 'You keep if linked wallets sell first'] as const;
  if (unsellable(card)) return labels.map((label) => ({ label, value: 'Can’t be sold' }));
  return [
    { label: labels[0], ...iceHolds(card) },
    { label: labels[1], value: usd(card.returnedUsd), note: BEFORE },
    // Причину пустой очереди снимок не хранит: называем все возможные, в том числе неудачную проверку кошельков.
    queueUsd !== null ? { label: labels[2], value: usd(queueUsd) } : {
      label: labels[2], value: 'Not checked', note: verdict.preliminary ? 'Linked wallets were not checked.'
        : 'Linked wallets were not found or could not be checked, or the price curve does not cover them.',
    },
  ];
}

const postHref = (card: CardSnapshot, url: string) =>
  `https://x.com/intent/post?${new URLSearchParams({ text: summary(card), url })}`;

interface Props {
  card: CardSnapshot | null;   // null — карточки нет или срок вышел
  error?: string;              // хранилище не ответило
  url: string;                 // полный адрес страницы — для поста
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
  // Все цифры карточки — с одной кривой (ADR-0023), её источник — lib/curve/build.ts.
  const stamp: Stamp = { source: 'Cetus Aggregator', at: card.pricesAt };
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
            <dd className="fine"><StampLabel stamp={stamp} /></dd>
          </div>
        ))}
      </dl>
      <p className="fine lost-name">
        Snapshot from <time dateTime={card.createdAt}>{utc(card.createdAt)}</time>{DOT}Sui checkpoint {card.checkpoint}{DOT}prices
        from <time dateTime={card.pricesAt}>{utc(card.pricesAt)}</time>. The numbers do not update.<br />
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
