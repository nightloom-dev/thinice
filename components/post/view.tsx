import type { ReactNode } from 'react';
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { ExplainResponse, Explanation, ParsedInput } from '../../src/contracts';
import { headline, whyOf } from '../claims';
import { lastStep, WhatIfChart } from '../ink/chart.tsx';
import { Button } from '../ink/forms.tsx';
import { NOT_CHECKED } from '../ink/lists.tsx';
import { Pen, Struck, Tick, Word } from '../ink/marks.tsx';
import { backText, cx, type Ice, iceOf, inPen, lossText } from '../ink/pen.ts';
import { Amount, Back, evenLine, parseUsd } from '../ink/text.tsx';
import { type Awaited, Blank, Line, phraseMs } from '../ink/wait.tsx';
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

interface PostLine { claim?: number; sum?: string; before: string; after: string }

// A dot in "1.5", "x.com" or after a list number doesn't end a sentence. Don't put a "+" on the first class:
// on "!!!…" it would backtrack and hang the page.
const SENTENCE_END = /(?<!^\s*\d{1,2})[.!?][^\s\p{L}\p{N}]*(?=\s|$)|\n/gmu;
// "$3k", "$3,000", "3000$" as a whole, but not "$3m" or "$1.5m".
const DOLLARS = /(?<![\p{L}\p{N}_])(?:\$ ?\d+(?:[.,]\d+)*k?|\d+(?:[.,]\d+)*k? ?\$)(?![\p{L}\p{N}_]|[.,]\d)/giu;
// The same without "$": "put in 5k, …". A function word or the end of the phrase must follow: "5k
// holders" and "5k LOFI" are not dollars.
const BARE = /(?<![\p{L}\p{N}\p{Sc}_.,:/#@+-])\d+(?:[.,]\d+)*k?(?![\p{L}\p{N}\p{Sc}_%+/–-]|[.,:]\d|[^\S\n]+(?!(?:in|into|on|at|for|from|and|but|because|so|now|today|already|this|here|before|after|usdc?|dollars|bucks)(?![\p{L}\p{N}_-]))[\p{L}\p{N}\p{Sc}])/giu;

/** Before the answer: an amount that the post names, so the phrase about it has its space at once. */
const namedUsd = (text: string) => [...text.matchAll(DOLLARS)].map(([words]) => Math.round(parseUsd(words))).find(Boolean);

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

  const lines: PostLine[] = [];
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

const Busy = ({ children, ...line }: Awaited & { children: string }) => (
  <Writing answer={children} waits cssMs={phraseMs}>
    <Pen as="p" className="ti-busy" ink={false}><Word served>{children}</Word><Line {...line} /></Pen>
  </Writing>
);
/** In seconds, how long it usually takes to read the text, then the pool and the wallets, then to compare the claims with them. */
const wait = { usual: [3, 11, 2], marks: [0.3, 0.85, 1] };
/** One phrase and one line for the whole check. */
function Pending({ checked: { coin, claims, explain, state }, onRetry }: { checked: Checked; onRetry: () => void }) {
  if (coin && !claims) return <Failed onRetry={onRetry}>We could not read the claims in this text.</Failed>;
  if (explain?.error) return <Failed onRetry={onRetry}>{explain.error.message}</Failed>;
  if (coin && (explain || !claims!.length) && (explain || state)) return null;
  return <Busy {...wait} got={!coin ? 0 : state ? 2 : 1}>checking the post</Busy>;
}

const Follow = ({ amountUsd, back }: { amountUsd: number; back: string }) => (
  <span>Follow it with {usd(amountUsd)} and <Pen size="value">{back}</Pen> comes back.</span>
);
const LONGEST = `${outcomeText('linked', false, false, 1_000)}.`;
/** "Consistent" next to a large loss would read as approval. */
const NOT_PRICE = ' It says nothing about the price.';
/** The longest result for a coin that can't be sold, whatever claims there are. */
const LONGEST_MATCH = `The network blocks selling it. ${headline([...Array<Status>(10).fill('supported'), 'not checkable'])}${NOT_PRICE}`;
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

/** Equals breakevenPct(), but also works when others sell first. back missing: not known yet, its numbers are empty lines. */
function BreakEven({ amountUsd, back, atMost, unchecked, coinType }: { amountUsd: number; back?: number; atMost?: boolean; unchecked?: boolean; coinType: string }) {
  return (
    <>
      <p aria-hidden={back === undefined || undefined}>
        <b>{back === undefined ? <Blank like="−50%" /> : lossText(back / amountUsd - 1, atMost)}</b> of your {usd(amountUsd)} {evenLine(back === undefined ? null : (amountUsd / back - 1) * 100, atMost)}
      </p>
      {unchecked && <p>Linked wallets were not checked.</p>}
      <p className="fine"><CoinType>{coinType}</CoinType></p>
    </>
  );
}

/** The longest condition has its space, so the amount under it stands where it has stood in the form. */
const Condition = ({ coinType, children }: { coinType: string; children: string }) => (
  <span data-room={`Buying ${coinType.split('::').at(-1)}. ${LONGEST}`}><span>{children}</span></span>
);

function LongestMoney({ coinType, amountUsd, above }: { coinType: string; amountUsd: number; above: boolean }) {
  return (
    <>
      {!above && <Amount label={<Condition coinType={coinType}>{BLANK}</Condition>} amount={amountUsd} back={amountUsd} state="through" />}
      <BreakEven amountUsd={amountUsd} back={amountUsd / 10_000} unchecked coinType={coinType} />
    </>
  );
}

/** alone: the claims have failed, so nothing above says that the pool is still being read. */
function Money({ coinType, amountUsd: asked, state, m, above, waiting, alone, onRetry }: {
  coinType: string; amountUsd: number; state?: ScreenState; m?: Model; above: boolean; waiting: boolean; alone: boolean; onRetry: () => void;
}) {
  const form = (
    <>
      {!above && <Amount label={<Condition coinType={coinType}>{`Buying ${coinType.split('::').at(-1)}.`}</Condition>} amount={asked} />}
      <BreakEven amountUsd={asked} coinType={coinType} />
    </>
  );
  if (!state || !m) return alone ? <Busy usual={[11]} got={0}>reading the pool</Busy> : form;
  const { amountUsd } = state;
  const { info, noMarket, unsellable } = m;
  const { back, atMost, state: ice, why } = exitOf(state, m);
  const buying = `Buying ${info?.symbol ?? 'this token'}.`;
  if (unsellable) {
    const said = `${buying} ${shortly(why!)}`;
    return (
      <>
        {above ? <p>{said}</p> : <Amount label={<Condition coinType={coinType}>{said}</Condition>} amount={amountUsd} back={0} state={ice} />}
        {shortly(why!) !== why && <details><summary>What the network answered</summary><p>{why}</p></details>}
      </>
    );
  }
  if (noMarket) return <p>{why}</p>;
  if (state.curve.error) return <Failed onRetry={onRetry}>{why}</Failed>;
  if (back === undefined) return <p><b>{NOT_CHECKED}</b> {why}</p>;
  if (waiting) return form;
  return (
    <>
      {!above && <Amount label={<Condition coinType={coinType}>{`${buying} ${why}:`}</Condition>} amount={amountUsd} back={back} atMost={atMost} state={ice} />}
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
  const named = coin && hasSum ? coin.amountUsd : namedUsd(text);
  return (
    <>
      <section className="post" aria-label="Claims in the post">
        <div className="post-from print-lead" role="status">
          <div><Pending checked={{ ...checked, explain }} onRetry={onRetry} /> {note}</div>
          {named && (
            <>
              <p className="held" aria-hidden="true"><Follow amountUsd={named} back={usd(named)} /> {LONGEST}</p>
              <p className="held" aria-hidden="true">{LONGEST_MATCH}</p>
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
        {coin && claims.length > 0 && (
          <p className={cx('fine', !explain?.data && 'held')} aria-hidden={!explain?.data || undefined}>Statuses come from the checks we ran for this post.</p>
        )}
      </section>
      {coin && (
        <section className="post-end" aria-label="What comes back">
          <div className="post-sum print-row" role="status">
            <div><Money {...coin} state={state} m={m} above={hasSum} waiting={waiting} alone={!checked.claims} onRetry={onRetry} /></div>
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
