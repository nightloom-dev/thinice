import type { ReactNode } from 'react';
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { ExplainResponse, Explanation, ParsedInput } from '../../src/contracts';
import { headline, whyOf } from '../claims';
import { lastStep, WhatIfChart } from '../ink/chart.tsx';
import { Button } from '../ink/forms.tsx';
import { NOT_CHECKED } from '../ink/lists.tsx';
import { Pen, Struck, Tick } from '../ink/marks.tsx';
import { backText, cx, type Ice, iceOf, inPen, lossText } from '../ink/pen.ts';
import { Amount, Back, evenLine, parseUsd } from '../ink/text.tsx';
import { Writing } from '../ink/writing.tsx';
import type { Remote } from '../load';
import { POST_CUT } from '../post-memo';
import { TokenCard } from '../snapshot/dialog';
import { largestLinked, model, outcomeLevel, type ScreenState } from '../token-screen/model';
import { eventsOf, inTurn, runScenario, screenEvents } from '../token-screen/scenario';
import { useOpened } from '../top-bar/opened';
import { CoinType, outcomeText, tokenHref, usd, usdCents } from '../ui';

type Status = Explanation['claims'][number]['status'];

export interface Checked {
  text: string;
  coin?: { coinType: string; amountUsd: number };   // missing: the post is still being read
  claims?: ParsedInput['claims'];                   // missing with a coin: nobody has read the claims
  explain?: Remote<ExplainResponse>;
  state?: ScreenState;
}

const BLANK = '\u00a0';
const usualLength = 280;

interface Line { claim?: number; sum?: string; before: string; after: string }

// A dot in "1.5", "x.com" or after a list number doesn't end a sentence. Don't put a "+" on the first class:
// on "!!!…" it would backtrack and hang the page.
const SENTENCE_END = /(?<!^\s*\d{1,2})[.!?][^\s\p{L}\p{N}]*(?=\s|$)|\n/gmu;
// "$3k", "$3,000", "3000$" as a whole, but not "$3m" or "$1.5m".
const DOLLARS = /(?<![\p{L}\p{N}_])(?:\$ ?\d+(?:[.,]\d+)*k?|\d+(?:[.,]\d+)*k? ?\$)(?![\p{L}\p{N}_]|[.,]\d)/giu;
// The same without "$": "put in 5k, …". A function word or the end of the phrase must follow: "5k
// holders" and "5k LOFI" are not dollars.
const BARE = /(?<![\p{L}\p{N}\p{Sc}_.,:/#@+-])\d+(?:[.,]\d+)*k?(?![\p{L}\p{N}\p{Sc}_%+/–-]|[.,:]\d|[^\S\n]+(?!(?:in|into|on|at|for|from|and|but|because|so|now|today|already|this|here|before|after|usdc?|dollars|bucks)(?![\p{L}\p{N}_-]))[\p{L}\p{N}\p{Sc}])/giu;

/** `lost`: quotes that aren't in the text word for word or whose place another one took. */
export function splitPost(text: string, quotes: string[], amountUsd?: number) {
  const spans: { from: number; to: number; claim: number }[] = [];
  const place = (quote: string) => {
    for (let from = text.indexOf(quote); from >= 0; from = text.indexOf(quote, from + 1)) {
      const to = from + quote.length;
      if (spans.every((other) => to <= other.from || other.to <= from)) return { from, to };
    }
    return undefined;
  };
  // Longest first: a short quote inside a long one must not take its place.
  quotes.map((quote, claim) => ({ quote, claim })).filter(({ quote }) => quote).sort((a, b) => b.quote.length - a.quote.length)
    .forEach(({ quote, claim }) => {
      const span = place(quote);
      if (span) spans.push({ ...span, claim });
    });
  spans.sort((a, b) => a.from - b.from);
  const ends = spans.map(({ to }, i) => to + /^\S*/.exec(text.slice(to, spans[i + 1]?.from))![0].length);
  const sum = amountUsd === undefined ? undefined : [...text.matchAll(DOLLARS), ...text.matchAll(BARE)]
    .map(({ index, 0: words }) => ({ words, from: index, to: index + words.length }))
    .find(({ words, from, to }) => usdCents(parseUsd(words)) === usdCents(amountUsd) && spans.every((span, i) => to <= span.from || ends[i]! <= from));
  const stops = [...text.matchAll(SENTENCE_END)].map(({ index, 0: words }) => index + words.length);

  const lines: Line[] = [];
  let done = 0;
  const plain = (to: number) => {
    const before = text.slice(done, to).trim();
    if (before) lines.push({ before, after: '' });
    done = to;
  };
  for (let i = 0; i <= spans.length; i++) {
    const next = spans[i];
    const until = next?.from ?? text.length;
    const hasSum = (to: number) => !!sum && done <= sum.from && sum.to <= to;
    const borders = stops.filter((stop) => done < stop && stop <= until);
    if (next && /,\s*$/.test(text.slice(done, until))) borders.push(until);
    const tail = borders[0] ?? (next ? done : until);
    if (i && !stops.includes(done) && !hasSum(tail)) {
      lines.at(-1)!.after += text.slice(done, tail).trimEnd();
      done = tail;
    }
    const open = next ? borders.at(-1) ?? done : until;
    const start = hasSum(until) && !hasSum(open) ? until : open;
    if (sum && hasSum(start)) {
      plain(borders.findLast((border) => border <= sum.from) ?? done);
      const to = borders.find((border) => border >= sum.to) ?? start;
      lines.push({ sum: sum.words, before: text.slice(done, sum.from).trimStart(), after: text.slice(sum.to, to).trimEnd() });
      done = to;
    }
    plain(start);
    if (!next) break;
    lines.push({ claim: next.claim, before: text.slice(done, next.from).trimStart(), after: text.slice(next.to, ends[i]) });
    done = ends[i]!;
  }
  const last = lines.at(-1);
  const rest = last && last.claim === undefined && last.sum === undefined ? lines.pop()!.before : '';
  return { lines, rest, lost: quotes.map((_, claim) => claim).filter((claim) => !spans.some((span) => span.claim === claim)) };
}

const GESTURE = { supported: 'holds', contradicted: 'cracks', 'not checkable': undefined } as const satisfies Record<Status, Ice | undefined>;

function Marked({ quote, after, state }: { quote: string; after: string; state?: Ice }) {
  if (!state) return quote + after;
  const words = quote.match(/\s*\S+\s*/g) ?? [quote];
  const last = words.pop();
  const [tail] = /^\S*/.exec(after)!;
  const struck = (word = '', key?: number) => <Struck key={key} state={state} narrow={word.trim().length < 5}>{word}</Struck>;
  return (
    <span data-ink-whole="">
      {words.map(struck)}
      <span className={tail.length < 4 ? 'ti-nowrap' : undefined}>{struck(last)}{tail}</span>{after.slice(tail.length)}
    </span>
  );
}

function Found({ said, state, why, waiting }: { said?: ReactNode; state?: Ice; why?: string; waiting: boolean }) {
  return (
    <>
      {waiting || said !== undefined
        ? <Pen as="p" className="tw-pen">{said ?? BLANK}{state === 'holds' && <Tick />}</Pen>
        : <p className="print-lead">{NOT_CHECKED}</p>}
      <p className="tw-why fine">{why ?? BLANK}</p>
    </>
  );
}

const Failed = ({ children, onRetry }: { children: ReactNode; onRetry: () => void }) => (
  <div>
    <p><b>{NOT_CHECKED}</b> {children}</p>
    <Button variant="text" onClick={onRetry}>Try again</Button>
  </div>
);

function Pending({ checked: { coin, claims, explain }, onRetry }: { checked: Checked; onRetry: () => void }) {
  if (!coin) return <Pen as="p">reading the post</Pen>;
  if (!claims) return <Failed onRetry={onRetry}>We could not read the claims in this text.</Failed>;
  if (explain?.error) return <Failed onRetry={onRetry}>{explain.error.message}</Failed>;
  return claims.length && !explain ? <Pen as="p">checking the claims</Pen> : null;
}

const Follow = ({ amountUsd, back }: { amountUsd: number; back: string }) => (
  <span>Follow it with {usd(amountUsd)} and <Pen size="value">{back}</Pen> comes back.</span>
);
const LONGEST = `${outcomeText('linked', false, false, 1_000)}.`;
/** "Consistent" next to a large loss would read as approval. */
const NOT_PRICE = ' It says nothing about the price.';
const shortly = (why: string) => (why.startsWith('The network rejects') ? 'The network blocks selling it' : why);

type Model = ReturnType<typeof model>;

function exitOf({ token, curve, amountUsd }: ScreenState, { verdict, answer, ownUsd, unsellable, counted }: Model): { back?: number; atMost?: boolean; state?: Ice; why?: string } {
  if (unsellable) return { back: 0, state: 'through', why: token.data!.sellable.detail };
  if (curve.error) return { why: curve.error.message };
  if (!verdict || answer.sumUsd === null || answer.shown === undefined) return { why: answer.reason };
  const level = outcomeLevel(amountUsd, answer.sumUsd, ownUsd, answer.shown !== 'you');
  const why = outcomeText(answer.named, answer.analysedOnly, false, largestLinked(counted)?.wallets.length);
  return { back: answer.sumUsd, atMost: answer.atMost, state: iceOf(level, verdict.level !== 'solid' || answer.atMost), why };
}

/** Equals breakevenPct(), but also works when others sell first. */
function BreakEven({ amountUsd, back, atMost, unchecked, coinType }: { amountUsd: number; back: number; atMost?: boolean; unchecked: boolean; coinType: string }) {
  return (
    <>
      <p><b>{lossText(back / amountUsd - 1, atMost)}</b> of your {usd(amountUsd)} {evenLine((amountUsd / back - 1) * 100, atMost)}</p>
      {unchecked && <p>Linked wallets were not checked.</p>}
      <p className="fine"><CoinType>{coinType}</CoinType></p>
    </>
  );
}

function LongestMoney({ coinType, amountUsd, above }: { coinType: string; amountUsd: number; above: boolean }) {
  return (
    <>
      {!above && <Amount label={`Buying ${coinType.split('::').at(-1)}. ${LONGEST}`} amount={amountUsd} back={amountUsd} state="through" />}
      <BreakEven amountUsd={amountUsd} back={amountUsd / 10_000} unchecked coinType={coinType} />
    </>
  );
}

function Money({ coinType, state, m, above, waiting, onRetry }: {
  coinType: string; state?: ScreenState; m?: Model; above: boolean; waiting: boolean; onRetry: () => void;
}) {
  if (!state || !m) return <Pen as="p">reading the pool</Pen>;
  const { amountUsd } = state;
  const { info, noMarket, unsellable } = m;
  const { back, atMost, state: ice, why } = exitOf(state, m);
  const buying = `Buying ${info?.symbol ?? 'this token'}.`;
  if (unsellable) {
    const said = `${buying} ${shortly(why!)}`;
    return (
      <>
        {above ? <p>{said}</p> : <Amount label={said} amount={amountUsd} back={0} state={ice} />}
        {shortly(why!) !== why && <details><summary>What the network answered</summary><p>{why}</p></details>}
      </>
    );
  }
  if (noMarket) return <p>{why}</p>;
  if (state.curve.error) return <Failed onRetry={onRetry}>{why}</Failed>;
  if (back === undefined) return <p><b>{NOT_CHECKED}</b> {why}</p>;
  if (waiting) return <Pen as="p">checking the claims</Pen>;
  return (
    <>
      {!above && <Amount label={`${buying} ${why}:`} amount={amountUsd} back={back} atMost={atMost} state={ice} />}
      <BreakEven amountUsd={amountUsd} back={back} atMost={atMost} unchecked={(state.clusters.data?.check.status ?? 'unknown') === 'unknown'} coinType={coinType} />
    </>
  );
}

function OutcomeChart({ state: { token: { data: token }, amountUsd }, m }: { state: ScreenState; m: Model }) {
  const { curves, answer, verdict } = m;
  if (!token?.liquidity.candles?.at(-1)?.close || !curves || !verdict) return null;
  const events = screenEvents(token, m);
  const at = inTurn(m.unsellable ? ['blocked'] : eventsOf(answer.shown!, events, m.base), lastStep);
  const scenario = { ...runScenario({ curves, amountUsd, events, at, sellAt: lastStep, quoted: m.quoted, tvlUsd: m.tvlUsd }), exitUsd: answer.sumUsd, atMost: !!answer.atMost };
  return <WhatIfChart bare liquidity={token.liquidity} curves={curves} scenario={scenario} events={events} at={at} />;
}

function read(checked: Checked) {
  const { claims = [], coin, state } = checked;
  const text = checked.text.slice(0, AI_MAX_CHARS);
  const post = splitPost(text, claims.map(({ quote }) => quote), coin?.amountUsd);
  const m = state && model(state);
  // The pen writes once, so the line with the amount and the statuses wait for each other.
  const hasSum = post.lines.some(({ sum }) => sum !== undefined);
  const ready = (!claims.length || !!checked.explain) && (!!state || !hasSum);
  const explain = ready ? checked.explain : undefined;
  const exit = ready && state && m ? exitOf(state, m) : undefined;
  const back = exit?.back === undefined ? undefined : inPen(backText(exit.back, exit.atMost));
  const words = exit?.why && `${shortly(exit.why).replace(/\.$/, '')}.`;
  const [why, condition] = back === undefined || m?.unsellable ? [words, undefined] : [undefined, words];
  const statuses = claims.map(({ quote }, i) => {
    const answer = explain?.data?.claims[i];
    return answer?.quote === quote ? answer.status : undefined;
  });
  const money = coin && hasSum && back && <Follow amountUsd={coin.amountUsd} back={back} />;
  const [answer, match] = headline(statuses).split(', and ');
  // `through` is also the level `broken`.
  const but = match && exit && (exit.back === undefined || exit.state === 'through') ? NOT_PRICE : '';
  let title: ReactNode, lead: ReactNode, note: ReactNode = <>{money} {money && words}</>;
  if (coin && checked.claims && !claims.length) title = 'We found no claims in this post.';
  else if (explain?.data && statuses.includes('contradicted')) title = answer;
  else if (explain?.data && money) [title, lead, note] = [money, condition, <>{why} {headline(statuses)}{but}</>];
  else if (explain?.data) [title, note] = [match ? `${answer}.` : answer, match && match[0]!.toUpperCase() + match.slice(1) + but];
  return { ...post, text, claims, coin, state, m, hasSum, ready, explain, exit, back, why, statuses, title, lead, note };
}

export function PostTitle({ checked }: { checked: Checked | null }) {
  const { title, lead } = checked ? read(checked) : {};
  const Question = title ? 'p' : 'h1';
  return (
    <div className="post-title" aria-live="polite">
      {title && (
        <div>
          <h1 className="print-title">{title}</h1>
          {lead && <p className="print-lead">{lead}</p>}
        </div>
      )}
      <div className={title ? 'held' : undefined} aria-hidden={title ? true : undefined}>
        <Question className="print-title">Is what the post says true?</Question>
        <p className="print-lead">We check each claim against the chain.</p>
      </div>
      <div className="held" aria-hidden="true">
        <p className="print-title"><Follow amountUsd={10_000} back={usd(10_000)} /></p>
        <p className="print-lead">{LONGEST}</p>
      </div>
    </div>
  );
}

export function PostView({ checked, onRetry }: { checked: Checked; onRetry: () => void }) {
  const { lines, rest, lost, text, claims, coin, state, m, hasSum, ready, explain, exit, back, why, statuses, note } = read(checked);
  const symbol = m?.info?.symbol || coin?.coinType.split('::').at(-1);
  useOpened(coin && symbol ? { what: 'X post', text: `${symbol} for ${usd(coin.amountUsd)}`, back: exit?.atMost ? back : exit?.back, coin: { ...coin, symbol }, own: true } : undefined);
  const found = (claim: number) => {
    const { quote } = claims[claim]!;
    const status = statuses[claim];
    // Empty until the coin's response, otherwise the text would change in front of the user.
    return { quote, said: status, state: status && GESTURE[status], why: status && state && whyOf(claims[claim]!, status, state.token.data), waiting: !explain };
  };
  const counted = (quote: string) => ({
    quote, said: back ? <>{back}<Back /></> : exit && m?.noMarket ? 'no exit market' : undefined,
    state: exit?.state, why, waiting: !exit,
  });
  const size = cx('tw-line', text.length > usualLength && 'is-long');
  const waiting = hasSum && !ready;
  return (
    <>
      <section className="post" aria-label="Claims in the post">
        <div className="post-from print-lead" role="status">
          <div><Pending checked={{ ...checked, explain }} onRetry={onRetry} /> {note}</div>
          {coin && hasSum && (
            <>
              <p className="held" aria-hidden="true"><Follow amountUsd={coin.amountUsd} back={usd(coin.amountUsd)} /> {LONGEST}</p>
              <p className="held" aria-hidden="true">{shortly('The network rejects')}. {headline([...claims.map(() => 'supported' as const), 'not checkable'])}{NOT_PRICE}</p>
            </>
          )}
        </div>
        <Writing answer={ready ? `post ${JSON.stringify([text, explain?.data?.claims, hasSum && back])}` : null} budgetMs={2_000}>
          <ul>
            {lines.map(({ claim, sum, before, after }, i) => {
              if (claim === undefined && sum === undefined) return <li key={i} className="tw-plain"><p className={size}>{before}</p></li>;
              const { quote, ...answer } = claim === undefined ? counted(sum!) : found(claim);
              return (
                <li key={i} className="tw">
                  <p className={size}>{before}<Marked quote={quote} after={after} state={answer.state} /></p>
                  <Found {...answer} />
                </li>
              );
            })}
          </ul>
          {rest && <p className={size}>{rest}</p>}
          {lost.length > 0 && (
            <ul>
              {lost.map((claim) => {
                const { quote, ...answer } = found(claim);
                return (
                  <li key={claim} className="tw">
                    <p className="print-lead"><q>{quote}</q>{!text.includes(quote) && <small> These exact words are not in the post.</small>}</p>
                    <Found {...answer} />
                  </li>
                );
              })}
            </ul>
          )}
        </Writing>
        {checked.text.length > AI_MAX_CHARS && <p className="fine">{POST_CUT}</p>}
        {explain?.data && <p className="fine">Statuses come from the checks we ran for this post.</p>}
      </section>
      {coin && (
        <section className="post-end" aria-label="What comes back">
          <div className="post-sum print-row" role="status">
            <div><Money coinType={coin.coinType} state={state} m={m} above={hasSum} waiting={waiting} onRetry={onRetry} /></div>
            <div className="held" aria-hidden="true"><LongestMoney {...coin} above={hasSum} /></div>
          </div>
          <div>
            <TokenCard {...coin} label="Share">
              <Button variant="primary" href={tokenHref(coin.coinType, coin.amountUsd)} prefetch={false}>Check this trade</Button>
            </TokenCard>
          </div>
          {state && m && !waiting && <OutcomeChart state={state} m={m} />}
        </section>
      )}
    </>
  );
}
