import type { ReactNode } from 'react';
import type { Check, CheckId, Explanation, ParsedInput, Status, TokenResponse } from '../../src/contracts';
import { NOT_CHECKED } from '../ink/lists.tsx';
import { Over, Pen, Tick } from '../ink/marks.tsx';
import { count, STROKE } from '../ink/pen.ts';
import { type Post, POST_CUT } from '../post-memo';

type Claim = ParsedInput['claims'][number];
type ClaimStatus = Explanation['claims'][number]['status'];

const MARK: Record<ClaimStatus, ReactNode> = {
  supported: <><Pen size="small">supported</Pen><Tick /></>,
  contradicted: <span className="ringed"><Pen size="small">contradicted</Pen><Over d={STROKE.ring} ring /></span>,
  'not checkable': <Pen size="small">not checkable</Pen>,
};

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

// The quote names one right only, so the answer must be about that one.
const NAMED: Partial<Record<CheckId, RegExp>> = { mint: /mint/i, freeze: /fr(?:ee|o)z/i, upgrade: /upgrad/i };
const MEANS: Record<Status, ClaimStatus> = { ok: 'supported', warn: 'contradicted', danger: 'contradicted', unknown: 'not checkable' };
// Only the first sentence: the second is about paused transfers.
const finding = ({ detail }: Check) => `${detail.replace(/\.(\s.*)?$/, '')}.`;
const LIQUIDITY = /\b(?:liquidity|lps?|pools?)\b/i;
const LOCK = /\b(?:lock|burn)/i;
// "$5M", "500k", "2 million", "5,000,000", but not the numbers in "2 pools" and "100% of LP".
const SIZE = /\$ ?\d|\d ?(?:[kmb]|thousand|million|billion)\b|\d,\d{3}/i;

export function whyOf({ quote, type }: Claim, status: ClaimStatus, token?: Pick<TokenResponse, 'rights' | 'sellable' | 'lp' | 'liquidity'>, where = 'in the full check'): string {
  if (type === 'other' && LIQUIDITY.test(quote)) {
    if (LOCK.test(quote)) {
      const holders = token?.lp && token.lp.status !== 'unknown';
      return `We can’t confirm a lock.${holders ? ` Who holds the liquidity is under Pool ${where}.` : ''}`;
    }
    if (SIZE.test(quote)) {
      return `We don’t check this number.${token?.liquidity.pools.length ? ` The pool’s real depth is under Pool ${where}.` : ''}`;
    }
  }
  if (type === 'safety') {
    const checks = token?.rights.checks ?? [];
    const [right, ...others] = checks.filter(({ id }) => NAMED[id]?.test(quote));
    if (right && !others.length && MEANS[right.status] === status) return finding(right);
    // ok on the upgrade check still means the code can be upgraded, so it can contradict the post.
    const upgrade = checks.find(({ id, status }) => id === 'upgrade' && status === 'ok');
    const flagged = [...checks, token?.sellable].some((check) => check && MEANS[check.status] === 'contradicted');
    if (status === 'contradicted' && upgrade && !flagged) return finding(upgrade);
  }
  return WHY[type][status];
}

/** The post is untrusted: rendered as text only. */
export function Tweet({ post: { text, claims, truncated } }: { post: Post }) {
  // Longest first: a quote that starts with a shorter one must be underlined to its end.
  const quotes = claims.map(({ quote }) => quote).sort((a, b) => b.length - a.length)
    .map((quote) => quote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  const parts = !text ? [] : quotes.length ? text.split(new RegExp(`(${quotes.join('|')})`)) : [text];
  if (!text && !truncated) return null;
  return (
    <div>
      {text && <blockquote className="print-row">{parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</blockquote>}
      <p className="fine">
        {text && 'The post you pasted. '}
        {truncated && <span role="status">{POST_CUT}</span>}
      </p>
    </div>
  );
}

/** "Not contradicted" doesn't mean "true". */
export const headline = (statuses: (ClaimStatus | undefined)[]) => {
  const having = (status: ClaimStatus) => statuses.filter((one) => one === status).length;
  const wrong = having('contradicted'), right = having('supported');
  if (wrong) return `${wrong} of ${statuses.length} claims ${wrong === 1 ? 'doesn’t' : 'don’t'} match the chain.`;
  const of = `${right} of ${count(statuses.length, 'claim')}`;
  if (!right) return `We could check ${of}.`;
  return `${right < statuses.length ? 'Only ' : ''}${of} could be checked, and ${right === 1 ? 'it matches' : 'they match'} the chain.`;
};

export function Claims({ data, claims = [], token, error }: { data?: Explanation['claims']; claims?: Claim[]; token?: TokenResponse; error?: string }) {
  const rows: { quote: string; status?: ClaimStatus }[] = data ?? claims;
  return (
    <section className="detail" aria-label="Claims in the post" aria-busy={!data && error === undefined}>
      <h2 className="print-row">{data?.length ? headline(data.map(({ status }) => status)) : 'Claims in the post'}</h2>
      <ul className="rights">
        {rows.map(({ quote, status }, i) => {
          const claim = claims.find((claim) => claim.quote === quote);
          return (
            <li key={i}>
              <q>{quote}</q>
              <span className="ans">{status ? MARK[status] : error === undefined ? '\u00a0' : NOT_CHECKED}</span>
              <p>{status && claim ? whyOf(claim, status, token, 'below') : '\u00a0'}</p>
            </li>
          );
        })}
      </ul>
      <p className="fine" role={data ? undefined : 'status'}>
        {data ? 'Statuses come from the checks run for the explanation of this post.' : error ?? 'Checking the claims…'}
      </p>
    </section>
  );
}
