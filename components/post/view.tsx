// Разбор поста (DESIGN.md «X post»): печатью — текст поста, пером — что показали наши проверки. Без сети и состояния.
import type { ReactNode } from 'react';
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { ExplainResponse, Explanation, ParsedInput, Stamp } from '../../src/contracts';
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
import { CoinType, DOT, outcomeText, StampLabel, tokenHref, usd, usdCents } from '../ui';

type Status = Explanation['claims'][number]['status'];

/** Отправленный текст и всё, что о нём узнали. Чего нет — ещё в пути. */
export interface Checked {
  text: string;
  coin?: { coinType: string; amountUsd: number };   // нет — пост ещё читают
  claims?: ParsedInput['claims'];                   // монета есть, а их нет — обещания никто не разбирал
  explain?: Remote<ExplainResponse>;
  state?: ScreenState;                              // ответы о монете, все сразу
}

/** Место под ответ: у пустой строки высоты нет. */
const BLANK = '\u00a0';
// Длиннее обычного поста — мельче: крупный кегль на 4000 знаков не читается.
const usualLength = 280;

/** Строка разбора: цитата номер `claim`, сумма из поста `sum` или, если нет ни того ни другого, просто текст в `before`. */
interface Line { claim?: number; sum?: string; before: string; after: string }

// Точка в «1.5», в «x.com» и после номера пункта «1.» предложения не кончает. Вторая точка, кавычка и эмодзи за ней —
// ещё его: их берёт второй класс, а «+» у первого делил бы с ним «!!!…» всеми способами и вешал страницу.
const SENTENCE_END = /(?<!^\s*\d{1,2})[.!?][^\s\p{L}\p{N}]*(?=\s|$)|\n/gmu;
// «$3k», «$3,000», «3000$» целиком: «$3m» и «$1.5m» — не они.
const DOLLARS = /(?<![\p{L}\p{N}_])(?:\$ ?\d+(?:[.,]\d+)*k?|\d+(?:[.,]\d+)*k? ?\$)(?![\p{L}\p{N}_]|[.,]\d)/giu;
// То же без «$»: «put in 5k, …», «5,000 into it». Дальше кончается фраза или идёт служебное слово: в «5k holders» и «5k LOFI» считают не доллары.
const BARE = /(?<![\p{L}\p{N}\p{Sc}_.,:/#@+-])\d+(?:[.,]\d+)*k?(?![\p{L}\p{N}\p{Sc}_%+/–-]|[.,:]\d|[^\S\n]+(?!(?:in|into|on|at|for|from|and|but|because|so|now|today|already|this|here|before|after|usdc?|dollars|bucks)(?![\p{L}\p{N}_-]))[\p{L}\p{N}\p{Sc}])/giu;

/**
 * Текст по строкам: в каждой одна цитата с остатком своего предложения, `claim` — её номер. Предложения без цитат —
 * своей строкой, фраза с суммой `amountUsd` вне цитат — тоже. `rest` — текст после последней цитаты или суммы, `lost` —
 * номера цитат, которых в тексте дословно нет или место которых заняла другая.
 */
export function splitPost(text: string, quotes: string[], amountUsd?: number) {
  const spans: { from: number; to: number; claim: number }[] = [];
  const place = (quote: string) => {
    for (let from = text.indexOf(quote); from >= 0; from = text.indexOf(quote, from + 1)) {
      const to = from + quote.length;
      if (spans.every((other) => to <= other.from || other.to <= from)) return { from, to };
    }
    return undefined;
  };
  // Длинные первыми: короткая цитата внутри длинной не отнимет у неё место.
  quotes.map((quote, claim) => ({ quote, claim })).filter(({ quote }) => quote).sort((a, b) => b.quote.length - a.quote.length)
    .forEach(({ quote, claim }) => {
      const span = place(quote);
      if (span) spans.push({ ...span, claim });
    });
  spans.sort((a, b) => a.from - b.from);
  // Точка или хвост слова сразу за цитатой остаются в её строке.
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
  // Между соседними цитатами: остаток предложения первой, предложения без цитат, начало предложения второй.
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

// «Not checkable» — ответ пером, но без жеста: слова поста мы не подтвердили и не опровергли.
const GESTURE = { supported: 'holds', contradicted: 'cracks', 'not checkable': undefined } as const satisfies Record<Status, Ice | undefined>;

/** Штрих на каждом слове: на две строки один штрих прошёл бы между ними. Пишутся они одним жестом. Точка за последним словом от него не отрывается. */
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

/** Ответ на строку и что за ним стоит. Ответ — пером, печатью — только «Not checked»: ответа нет. `waiting` — место под ответ. */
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

/** Чего ещё ждём или почему обещания не разобраны. Сам ответ — в заголовке экрана. */
function Pending({ checked: { coin, claims, explain }, onRetry }: { checked: Checked; onRetry: () => void }) {
  if (!coin) return <Pen as="p">reading the post</Pen>;
  if (!claims) return <Failed onRetry={onRetry}>We could not read the claims in this text.</Failed>;
  if (explain?.error) return <Failed onRetry={onRetry}>{explain.error.message}</Failed>;
  return claims.length && !explain ? <Pen as="p">checking the claims</Pen> : null;
}

/** Сколько вернётся с суммой из поста. Условие — рядом, второй раз внизу его нет. */
const Follow = ({ amountUsd, back }: { amountUsd: number; back: string }) => (
  <span>Follow it with {usd(amountUsd)} and <Pen size="value">{back}</Pen> comes back.</span>
);
/** Самое длинное условие: держит место, пока настоящего нет. */
const LONGEST = `${outcomeText('linked', false, false, 1_000)}.`;
/** «Сходится» рядом с большой потерей или без суммы читалось бы как одобрение. */
const NOT_PRICE = ' It says nothing about the price.';
/** Отказ сети приходит с текстом её ошибки любой длины: на экране — коротко, целиком он раскрывается под разбором. */
const shortly = (why: string) => (why.startsWith('The network rejects') ? 'The network blocks selling it' : why);

type Model = ReturnType<typeof model>;

/** Сколько вернётся и при каком условии — та же сумма, с которой откроется экран токена. Без `back` — почему её нет. */
function exitOf({ token, curve, amountUsd }: ScreenState, { verdict, answer, ownUsd, unsellable, counted }: Model): { back?: number; atMost?: boolean; state?: Ice; why?: string } {
  if (unsellable) return { back: 0, state: 'through', why: token.data!.sellable.detail };
  if (curve.error) return { why: curve.error.message };
  if (!verdict || answer.sumUsd === null || answer.shown === undefined) return { why: answer.reason };
  const level = outcomeLevel(amountUsd, answer.sumUsd, ownUsd, answer.shown !== 'you');
  const why = outcomeText(answer.shown, answer.analysedOnly, false, largestLinked(counted)?.wallets.length);
  return { back: answer.sumUsd, atMost: answer.atMost, state: iceOf(level, verdict.level !== 'solid' || answer.atMost), why };
}

/** Доля, безубыток и источник. Про ту же сумму, что рядом или наверху: столько же, сколько даёт breakevenPct(), но и когда раньше продают другие. */
function BreakEven({ amountUsd, back, atMost, unchecked, stamp, coinType }: { amountUsd: number; back: number; atMost?: boolean; unchecked: boolean; stamp?: Stamp; coinType: string }) {
  return (
    <>
      <p><b>{lossText(back / amountUsd - 1, atMost)}</b> of your {usd(amountUsd)} {evenLine((amountUsd / back - 1) * 100, atMost)}</p>
      {unchecked && <p>Linked wallets were not checked.</p>}
      {stamp && <p className="fine"><StampLabel stamp={stamp} />{DOT}<CoinType>{coinType}</CoinType></p>}
    </>
  );
}

/** Самый длинный ответ об этой монете: держит место, пока настоящего нет. Тип монеты известен сразу, символ — ещё нет: берём имя из типа. Ноль — самая широкая цифра шрифта. */
function LongestMoney({ coinType, amountUsd, above }: { coinType: string; amountUsd: number; above: boolean }) {
  return (
    <>
      {!above && <Amount label={`Buying ${coinType.split('::').at(-1)}. ${LONGEST}`} amount={amountUsd} back={amountUsd} state="through" />}
      <BreakEven amountUsd={amountUsd} back={amountUsd / 10_000} unchecked stamp={{ source: 'Cetus Aggregator', at: '0000-00-00T00:00:00Z' }} coinType={coinType} />
    </>
  );
}

/** Сумма крупно, доля и безубыток. `above` — в посте есть сумма: она с условием уже стоит наверху, и здесь её нет; `waiting` — там условия ещё нет. */
function Money({ coinType, state, m, above, waiting, onRetry }: {
  coinType: string; state?: ScreenState; m?: Model; above: boolean; waiting: boolean; onRetry: () => void;
}) {
  if (!state || !m) return <Pen as="p">reading the pool</Pen>;
  const { amountUsd } = state;
  const { answer, info, noMarket, unsellable } = m;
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
  // Без суммы и условия доля не стоит ни секунды: ждём, пока они появятся наверху.
  if (waiting) return <Pen as="p">checking the claims</Pen>;
  return (
    <>
      {!above && <Amount label={`${buying} ${why}:`} amount={amountUsd} back={back} atMost={atMost} state={ice} />}
      <BreakEven amountUsd={amountUsd} back={back} atMost={atMost} unchecked={(state.clusters.data?.check.status ?? 'unknown') === 'unknown'} stamp={answer.stamp} coinType={coinType} />
    </>
  );
}

/** График экрана токена в том же исходе. Нет свечей или линии — нет и места под него. */
function OutcomeChart({ state: { token: { data: token }, amountUsd }, m }: { state: ScreenState; m: Model }) {
  const { curves, answer, verdict } = m;
  if (!token?.liquidity.candles?.at(-1)?.close || !curves || !verdict) return null;
  const events = screenEvents(token, m);
  const at = inTurn(m.unsellable ? ['blocked'] : eventsOf(answer.shown!, events, m.base), lastStep);
  const scenario = { ...runScenario({ curves, amountUsd, events, at, sellAt: lastStep, quoted: m.quoted, tvlUsd: m.tvlUsd }), exitUsd: answer.sumUsd, atMost: !!answer.atMost };
  return <WhatIfChart bare liquidity={token.liquidity} curves={curves} scenario={scenario} events={events} at={at} />;
}

/** Что известно о посте: строки, статусы и итог. `title` — ответ в заголовок экрана, нет — ещё ждём; `lead` — строка под ним; `note` — что к нему добавить. */
function read(checked: Checked) {
  const { claims = [], coin, state } = checked;
  const text = checked.text.slice(0, AI_MAX_CHARS);
  const post = splitPost(text, claims.map(({ quote }) => quote), coin?.amountUsd);
  const m = state && model(state);
  // Перо пишет один раз: строка с суммой ждёт статусы, а статусы — её. Нет такой строки — статусы не ждут ответов о монете.
  const hasSum = post.lines.some(({ sum }) => sum !== undefined);
  const ready = (!claims.length || !!checked.explain) && (!!state || !hasSum);
  const explain = ready ? checked.explain : undefined;
  const exit = ready && state && m ? exitOf(state, m) : undefined;
  const back = exit?.back === undefined ? undefined : inPen(backText(exit.back, exit.atMost));
  // Одни слова на два случая: почему суммы нет или она $0 — и при каком условии она вернётся.
  const words = exit?.why && `${shortly(exit.why).replace(/\.$/, '')}.`;
  const [why, condition] = back === undefined || m?.unsellable ? [words, undefined] : [undefined, words];
  // Статусы приходят в порядке запроса; чужой цитате статус не отдаём.
  const statuses = claims.map(({ quote }, i) => {
    const answer = explain?.data?.claims[i];
    return answer?.quote === quote ? answer.status : undefined;
  });
  const money = coin && hasSum && back && <Follow amountUsd={coin.amountUsd} back={back} />;
  const [answer, match] = headline(statuses).split(', and ');
  // Плохой выход — суммы нет или уровень `broken`, а это жест `through`.
  const but = match && exit && (exit.back === undefined || exit.state === 'through') ? NOT_PRICE : '';
  let title: ReactNode, lead: ReactNode, note: ReactNode = <>{money} {money && words}</>;
  if (coin && checked.claims && !claims.length) title = 'We found no claims in this post.';
  else if (explain?.data && statuses.includes('contradicted')) title = answer;
  // Ничего не опровергнуто — первыми деньги: «проверили, сходится» в заголовке читалось бы как одобрение.
  else if (explain?.data && money) [title, lead, note] = [money, condition, <>{why} {headline(statuses)}{but}</>];
  else if (explain?.data) [title, note] = [match ? `${answer}.` : answer, match && match[0]!.toUpperCase() + match.slice(1) + but];
  return { ...post, text, claims, coin, state, m, hasSum, ready, explain, exit, back, why, statuses, title, lead, note };
}

/** Заголовок экрана: вопрос, а после проверки — ответ на него. Место под оба занято сразу: поле под ними не сдвигается. */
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
    // Пояснение зависит от ответа о монете: до него место пустое, иначе текст сменился бы на глазах.
    return { quote, said: status, state: status && GESTURE[status], why: status && state && whyOf(claims[claim]!, status, state.token.data), waiting: !explain };
  };
  /** Ответ на сумму из поста: сколько вернётся, а если нисколько — почему. */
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
          {/* Место под самый длинный ответ при любой ширине: его не видно и не слышно, строки ниже не сдвигаются. Длиннее всего деньги с условием или отказ сети с итогом проверки. */}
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
        {/* Времени этих проверок в ответе нет (ADR-0029) — не пишем. */}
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
