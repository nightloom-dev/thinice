// Разбор поста (DESIGN.md «X post»): печатью — текст поста, пером — что показали наши проверки. Без сети и состояния.
import type { ReactNode } from 'react';
import { AI_MAX_CHARS } from '../../lib/thresholds.ts';
import type { ExplainResponse, Explanation, ParsedInput } from '../../src/contracts';
import { headline, WHY } from '../claims';
import { Button } from '../ink/forms.tsx';
import { NOT_CHECKED } from '../ink/lists.tsx';
import { Pen, Struck, Tick } from '../ink/marks.tsx';
import { cx, type Ice, iceOf } from '../ink/pen.ts';
import { Amount, evenLine } from '../ink/text.tsx';
import { Writing } from '../ink/writing.tsx';
import type { Remote } from '../load';
import { POST_CUT } from '../post-memo';
import { TokenCard } from '../snapshot/dialog';
import { model, outcomeLevel, type ScreenState } from '../token-screen/model';
import { outcomeText, StampLabel, tokenHref } from '../ui';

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

/**
 * Текст по строкам: в каждой одна цитата, `claim` — её номер. `rest` — текст после последней, `lost` — номера цитат,
 * которых в тексте дословно нет или место которых заняла другая.
 */
export function splitPost(text: string, quotes: string[]) {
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

  let done = 0;
  const lines = spans.map(({ from, to, claim }, i) => {
    // Точка или хвост слова сразу за цитатой остаются в её строке.
    const [after] = /^\S*/.exec(text.slice(to, spans[i + 1]?.from))!;
    const line = { claim, before: text.slice(done, from).trimStart(), after };
    done = to + after.length;
    return line;
  });
  return { lines, rest: text.slice(done).trim(), lost: quotes.map((_, claim) => claim).filter((claim) => !spans.some((span) => span.claim === claim)) };
}

// «Not checkable» — без жеста и печатью: этого мы не проверяли.
const GESTURE = { supported: 'holds', contradicted: 'cracks', 'not checkable': undefined } as const satisfies Record<Status, Ice | undefined>;

/** Штрих на каждом слове: на две строки один штрих прошёл бы между ними. Пишутся они одним жестом. `after` от последнего слова не отрывается. */
function Marked({ quote, after, state }: { quote: string; after: string; state?: Ice }) {
  if (!state) return quote + after;
  const words = quote.match(/\s*\S+\s*/g) ?? [quote];
  const last = words.pop();
  return (
    <span data-ink-whole="">
      {words.map((word, i) => <Struck key={i} state={state}>{word}</Struck>)}
      <span className={after.length < 4 ? 'ti-nowrap' : undefined}><Struck state={state}>{last}</Struck>{after}</span>
    </span>
  );
}

/** Слово статуса и что за ним стоит. `waiting` — место под ответ. */
function Found({ status, why, waiting }: { status?: Status; why?: string; waiting: boolean }) {
  return (
    <>
      {waiting || (status && GESTURE[status])
        ? <Pen as="p" className="tw-pen">{status ?? BLANK}{status === 'supported' && <Tick />}</Pen>
        : <p className="print-lead">{status ?? NOT_CHECKED}</p>}
      <p className="tw-why fine">{why ?? BLANK}</p>
    </>
  );
}

const Failed = ({ children, onRetry }: { children: ReactNode; onRetry: () => void }) => (
  <>
    <p><b>{NOT_CHECKED}</b> {children}</p>
    <Button variant="text" onClick={onRetry}>Try again</Button>
  </>
);

function Summary({ checked: { coin, claims, explain }, onRetry }: { checked: Checked; onRetry: () => void }) {
  if (!coin) return <Pen as="p">reading the post</Pen>;
  if (!claims) return <Failed onRetry={onRetry}>We could not read the claims in this text.</Failed>;
  if (!claims.length) return <p>We found no claims in this post.</p>;
  if (explain?.error) return <Failed onRetry={onRetry}>{explain.error.message}</Failed>;
  return explain?.data ? <h2 className="print-lead"><b>{headline(explain.data.claims)}</b></h2> : <Pen as="p">checking the claims</Pen>;
}

/** Сумма назад — та же, с которой откроется экран токена. */
function Money({ coin: { coinType, amountUsd }, state, onRetry }: { coin: NonNullable<Checked['coin']>; state?: ScreenState; onRetry: () => void }) {
  if (!state) return <Pen as="p">reading the pool</Pen>;
  const { verdict, answer, outcomes, info, noMarket, unsellable } = model(state);
  const linked = state.clusters.data?.check.status;
  const buying = `Buying ${info?.symbol ?? 'this token'}.`;
  if (unsellable) return <Amount label={`${buying} ${state.token.data!.sellable.detail}`} amount={amountUsd} back={0} state="through" />;
  if (noMarket) return <p>{state.curve.error!.message}</p>;
  if (state.curve.error) return <Failed onRetry={onRetry}>{state.curve.error.message}</Failed>;
  if (!verdict || answer.sumUsd === null || answer.shown === undefined) return <p><b>{NOT_CHECKED}</b> {answer.reason}</p>;
  const level = outcomeLevel(amountUsd, answer.sumUsd, outcomes.find(({ id }) => id === 'you')!.usd, answer.shown !== 'you');
  return (
    <>
      <Amount
        label={<>{buying} {outcomeText(answer.shown, answer.analysedOnly)}:</>}
        amount={amountUsd} back={answer.sumUsd} state={iceOf(level, verdict.level !== 'solid')}
      />
      {/* Про ту же сумму, что рядом: столько же, сколько даёт breakevenPct(), но и когда раньше продают другие. */}
      <p>{evenLine((amountUsd / answer.sumUsd - 1) * 100)}</p>
      {(linked ?? 'unknown') === 'unknown' && <p>Linked wallets were not checked.</p>}
      {answer.stamp && <p className="fine"><StampLabel stamp={answer.stamp} /> · <code>{coinType}</code></p>}
    </>
  );
}

export function PostView({ checked, onRetry }: { checked: Checked; onRetry: () => void }) {
  const { claims = [], coin, explain, state } = checked;
  const text = checked.text.slice(0, AI_MAX_CHARS);
  const { lines, rest, lost } = splitPost(text, claims.map(({ quote }) => quote));
  const found = (claim: number) => {
    const { quote, type } = claims[claim]!;
    // Статусы приходят в порядке запроса; чужой цитате статус не отдаём.
    const answer = explain?.data?.claims[claim];
    const status = answer?.quote === quote ? answer.status : undefined;
    return { quote, status, why: status && WHY[type][status], waiting: !explain };
  };
  const size = cx('tw-line', text.length > usualLength && 'is-long');
  return (
    <>
      <section className="post" aria-label="Claims in the post">
        <div className="post-from print-lead" role="status"><Summary checked={checked} onRetry={onRetry} /></div>
        <Writing answer={explain?.data ? `post ${JSON.stringify([text, explain.data.claims])}` : null} budgetMs={2_000}>
          <ul>
            {lines.map(({ claim, before, after }) => {
              const { quote, ...answer } = found(claim);
              return (
                <li key={claim} className="tw">
                  <p className={size}>{before}<Marked quote={quote} after={after} state={answer.status && GESTURE[answer.status]} /></p>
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
          <div className="post-sum print-row" role="status"><Money coin={coin} state={state} onRetry={onRetry} /></div>
          <div>
            <TokenCard {...coin} label="Card for X">
              <Button variant="primary" href={tokenHref(coin.coinType, coin.amountUsd)} prefetch={false}>Check this trade</Button>
            </TokenCard>
          </div>
        </section>
      )}
    </>
  );
}
