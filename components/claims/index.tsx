// Пост из X: цитата над сценой и блок «Claims in the post» под ней (SPEC §8.2, AC-6, DESIGN «Доказательства»).
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { Explanation, ParsedInput } from '../../src/contracts';
import type { Post } from '../post-memo';
import { Badge, Notice, Skeleton } from '../ui';

type Claim = ParsedInput['claims'][number];
type ClaimStatus = Explanation['claims'][number]['status'];

// Слово статуса — из ТЗ, цвет и иконка — от бейджа.
const KIND = { supported: 'ok', contradicted: 'danger', 'not checkable': 'unknown' } as const;

// Что стоит за словом: какие проверки отвечают за тему обещания (ADR-0012).
const words = (supported: string, contradicted: string, unchecked: string): Record<ClaimStatus, string> =>
  ({ supported, contradicted, 'not checkable': unchecked });
const WHY: Record<Claim['type'], Record<ClaimStatus, string>> = {
  safety: words(
    'The mint, freeze, upgrade and sell checks found no problem.',
    'At least one of the mint, freeze, upgrade or sell checks raised a flag.',
    'Not all of the mint, freeze, upgrade and sell checks could run.',
  ),
  holders: words(
    'The linked wallets check found no problem.',
    'The linked wallets check raised a flag.',
    'The linked wallets check could not run.',
  ),
  liquidity: words(
    'Only checked that the token can be sold. Amounts in the claim are not compared.',
    'The sell check raised a flag. Amounts in the claim are not compared.',
    'The sell check could not run.',
  ),
  price_target: words('', '', 'A price forecast. Nothing on chain can check it.'),
  other: words('', '', 'We have no check for this kind of claim.'),
};

/** Текст поста; цитаты обещаний подчёркнуты. Текст недоверенный: только как текст (INV-16). */
export function Tweet({ post: { text, claims, truncated } }: { post: Post }) {
  // Длинные первыми: иначе цитата, начинающаяся с другой, подчёркнута только по короткую.
  const quotes = claims.map(({ quote }) => quote).sort((a, b) => b.length - a.length)
    .map((quote) => quote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  // Разбиение с группой: цитаты — на нечётных местах.
  const parts = !text ? [] : quotes.length ? text.split(new RegExp(`(${quotes.join('|')})`)) : [text];
  if (!text && !truncated) return null;
  return (
    <div className="tweet">
      {text && <p tabIndex={0}>{parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</p>}
      <footer>
        {text && 'The post you pasted. '}
        {truncated && (
          <span role="status">The post is longer than {AI_MAX_CHARS.toLocaleString('en-US')} characters. Only its beginning was read.</span>
        )}
      </footer>
    </div>
  );
}

const headline = (data: Explanation['claims']) => {
  const wrong = data.filter(({ status }) => status === 'contradicted').length;
  if (wrong === 0) return 'No claim is contradicted by the checks';
  return `${wrong} of ${data.length} claims ${wrong === 1 ? 'doesn’t' : 'don’t'} match the chain`;
};

/** Без data и error — загрузка. `claims` из поста дают тему для пояснения. */
export function Claims({ data, claims, error }: { data?: Explanation['claims']; claims?: Claim[]; error?: string }) {
  return (
    <section className="claims" aria-label="Claims in the post">
      <h2>{data?.length ? headline(data) : 'Claims in the post'}</h2>
      {error ? (
        <Notice kind="error" reason={error} />
      ) : !data ? (
        <Skeleton label="claims" />
      ) : (
        <>
          <ul>
            {data.map(({ quote, status }, i) => {
              const type = claims?.find((claim) => claim.quote === quote)?.type;
              return (
                <li key={i}>
                  <q>{quote}</q>
                  <Badge kind={KIND[status]} word={status} />
                  {type && <p>{WHY[type][status]}</p>}
                </li>
              );
            })}
          </ul>
          {/* Времени этих проверок в ответе нет (ADR-0029) — не пишем. */}
          <p className="fine">Statuses come from the checks run for the explanation of this post.</p>
        </>
      )}
    </section>
  );
}
