'use client';
// Checks run only while the page is open, and the text says so.
import { usePathname } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SCREEN_STALE_MS } from '../../lib/thresholds';
import { Button } from '../ink/forms.tsx';
import { Log, type LogRow, NOT_CHECKED } from '../ink/lists.tsx';
import { count, inPen, roundUsd, usd, usdSmall } from '../ink/pen.ts';
import { Notice, Verdict, type Wait } from '../ink/text.tsx';
import { phraseMs } from '../ink/wait.tsx';
import { Writing } from '../ink/writing.tsx';
import { CoinType, tokenHref, utc } from '../ui';
import { useBusy } from './busy';
import { checkCoins, compare, type Difference, inWords, newsOf, type Reports, settled, snapshot } from './checks';
import { closeNews, type Coin, forget, readCoins, type Snapshot, unwatch, useCoins, watch } from './store';

/** An incomplete snapshot has nothing to compare, so wait for all three reports. */
export function Watch({ reports, ...coin }: Pick<Coin, 'coinType' | 'symbol' | 'amountUsd' | 'tokens'> & { reports: Reports }) {
  const on = !!useCoins()?.find(({ coinType }) => coinType === coin.coinType)?.on;
  const [refused, setRefused] = useState(false);
  const press = () => setRefused(!(on ? unwatch(coin.coinType) : watch({ ...coin, was: snapshot(reports, coin) })));
  return (
    <>
      <Button disabled={!on && !settled(reports)} onClick={press}>{on ? 'Stop watching' : 'Watch'}</Button>
      {refused && <p className="fine" role="status">This browser does not let us keep the list.</p>}
    </>
  );
}

export const useNews = () => (useCoins() ?? []).filter(newsOf).length;

/** The URL can't tell: on another wallet `?tab=watching` opens a different tab. */
let listed = false;
const onListed = new Set<() => void>();
function setListed(on: boolean) {
  listed = on;
  onListed.forEach((notify) => notify());
}
const subscribeListed = (notify: () => void) => {
  onListed.add(notify);
  return () => void onListed.delete(notify);
};

export function News() {
  const latest = useCoins()?.find(newsOf);
  const busy = useBusy();
  const path = usePathname();
  const hidden = useSyncExternalStore(subscribeListed, () => listed, () => false);
  const [coin, setCoin] = useState<Coin>();
  if (!busy && coin !== latest) setCoin(latest);
  if (!coin || hidden) return null;
  const { changes, sum } = newsOf(coin)!;
  const line = {
    title: `${coin.symbol}: ${changes.join(' ')}`,
    actions: <>
      {/* `::` in a URL may be encoded or not. */}
      {decodeURIComponent(path) !== `/t/${coin.coinType}` && <Button size="sm" href={tokenHref(coin.coinType, coin.amountUsd)} prefetch={false}>See it</Button>}
      <Button size="sm" onClick={() => closeNews(coin.coinType)}>Close</Button>
    </>,
  };
  const what = coin.boughtAt || coin.tokens !== undefined ? 'the tokens you hold' : usd(coin.amountUsd);
  return (
    <Writing answer={['news', coin.coinType, coin.symbol, ...changes, sum && inPen(sum.amount), sum && inPen(sum.back)].join(' ')} budgetMs={900}>
      <div data-ink="slide"><div>{sum ? <Notice {...line} {...sum}>for {what}, if you sell first.</Notice> : <Notice {...line} />}</div></div>
    </Writing>
  );
}

const unit = 'comes back if you sell first';
const worth = (check: Snapshot | null): Pick<LogRow, 'pen' | 'print' | 'unit'> => (check?.backUsd == null ? { print: NOT_CHECKED, unit } : { pen: check.backUsd, unit });
const unchecked = ({ boughtAt }: Coin) => (boughtAt ? 'Not checked since you bought' : 'Not checked yet');
/** The wallet isn't read: coins may have been sold or bought elsewhere. */
const COUNTED = 'Only buys made on this site. Sales are not subtracted.';
const KEPT = 'The list is kept only in this browser.';

export function Since({ coin }: { coin: Coin }) {
  const { coinType, amountUsd, boughtAt, was, now } = coin;
  const found = was && now && compare(was, now);
  // The amount became known after the purchase, so the purchase date doesn't belong to it.
  const late = boughtAt && was && was.backUsd !== null && Date.parse(was.stamp.at) > Date.parse(boughtAt);
  return (
    <section aria-label="What changed">
      <h2 className="print-row outs-head">{boughtAt ? 'Since you bought' : 'Since you started watching'}</h2>
      <Writing answer={was && now ? ['since', coinType, was.backUsd?.toFixed(), now.backUsd?.toFixed()].join(' ') : null} budgetMs={600}><Log rows={[
        {
          id: 'was', when: boughtAt ? utc(boughtAt) : was && utc(was.stamp.at), what: `You ${boughtAt ? 'paid' : 'looked at'} ${usdSmall(amountUsd)}`,
          note: boughtAt && <>{COUNTED}{late && <> What comes back was first checked <time dateTime={was.stamp.at}>{utc(was.stamp.at)}</time>.</>}</>,
          ...(was && worth(was)), state: found?.sum && 'old', stood: true,
        },
        now && found
          ? { id: 'now', when: utc(now.stamp.at), what: inWords(found, now.why), ...worth(now), state: 'now' }
          : { id: 'now', what: was ? 'No new check yet' : unchecked(coin), state: 'next' },
      ]} /></Writing>
      <p className="fine">If you sell first. We check when you open this page.</p>
    </section>
  );
}

interface Progress { done: number; all: number }

function losses(found: (Difference | null | undefined)[]) {
  const worse = found.filter((one) => one?.worse).length;
  const less = found.filter((one) => one?.sum && one.sum.back < one.sum.amount).length;
  return [worse && `rights got worse on ${worse}`, less && `less comes back from ${less}`].filter((words) => words !== 0);
}

/** In seconds: the browser's list, and one coin whose reports are not in the server's cache. */
const usual = { list: 1, coin: 11 };

/** The same place for all states of the list: the pen writes over what it has written before. say null: not known yet. */
function Headline({ about = '', wait, ...verdict }: { about?: string; title: string; say: string | null; reason: ReactNode; wait?: Wait }) {
  const waits = verdict.say === null;
  return (
    <Writing answer={waits ? wait!.say : `watching ${about} ${verdict.say}`} waits={waits} keep cssMs={waits ? phraseMs : undefined} budgetMs={700}>
      <Verdict {...verdict} wait={wait} />
    </Writing>
  );
}

export function WatchingList({ coins, progress, onCheck, onStop, onClose, onForget }: {
  coins?: Coin[]; progress?: Progress; onCheck?: () => void;
  onStop?: (coinType: string) => void; onClose?: (coinType: string) => void; onForget?: (coinType: string) => void;
}) {
  if (!coins) return <><Headline title="Watching" say={null} wait={{ say: 'reading the list', line: { usual: [usual.list], got: 0 } }} reason={KEPT} /></>;
  if (!coins.length) {
    return (
      <>
        <Headline title="Watching" say="nothing yet" reason="This browser is not watching any coins. Open a coin and press Watch." />
        <div className="btns"><Button variant="primary" href="/check">Check a coin</Button></div>
      </>
    );
  }
  const rows = coins.map((coin) => ({ coin, last: coin.now ?? coin.was, found: coin.was && coin.now && compare(coin.was, coin.now) }));
  const changed = rows.filter(({ found }) => found?.changes.length).length;
  const quiet = rows.every(({ found }) => found && !found.changes.length && !found.gaps.length);
  const moves = rows.flatMap(({ found }) => (found?.sum ? [found.sum.back - found.sum.amount] : []));
  const total = moves.reduce((all, by) => all + by, 0), difference = roundUsd(Math.abs(total));
  const less = moves.filter((by) => by < 0).length;
  const more = moves.length - less;
  // Losses and gains together: name the loss, and call the total "in total" so the two don't conflict.
  const say = losses(rows.map(({ found }) => found))[0] ?? (more ? `more comes back from ${more}` : changed ? `${changed} changed`
    : quiet ? 'all quiet' : rows.some(({ found }) => found) ? 'not fully checked' : 'no new check yet');
  // Compared with the last closed news, not with the first check, so the numbers may differ from the pen's.
  const news = coins.flatMap((coin) => newsOf(coin) ?? []);
  const named = losses(news).join(', ');
  const closed = coins.some(({ seen }) => seen);
  const told = !news.length || (named === say && !closed) ? KEPT
    : !named ? `${count(news.length, 'coin')} changed.` : closed ? `New: ${named}.` : `${named[0]!.toUpperCase()}${named.slice(1)}.`;
  const busy = !changed && !quiet && !!progress;
  return (
    <>
      <Headline about={coins.map(({ coinType }) => coinType).join(' ')} title={`Watching ${count(coins.length, 'coin')},`} say={busy ? null : say}
        wait={{ say: 'checking them now', line: { usual: coins.map(() => usual.coin), marks: coins.map((_, i) => (i + 1) / coins.length), got: busy ? progress.done : coins.length } }}
        reason={difference === 0 ? told
          : <><b>{usdSmall(difference)} {total < 0 ? 'less' : 'more'}</b> comes back {less > 0 && more > 0 && 'in total '}than at first. {told}</>} />
      <div className="btns"><Button variant="primary" disabled={!!progress} onClick={onCheck}>Check now</Button></div>
      <p className="fine" role="status">{progress ? `Checking ${progress.done + 1} of ${progress.all}.` : 'We check when you open this page.'}</p>
      <Log head={['Last check', 'Coin', 'Comes back if you sell first']} rows={rows.map(({ coin, last, found }) => {
        const { coinType, symbol, amountUsd, tokens, boughtAt } = coin;
        return {
          id: coinType, when: last && utc(last.stamp.at), what: symbol, href: tokenHref(coinType, amountUsd),
          note: <>
            {!!found?.rights.length && <span className="print-row">{found.rights.join(' ')}</span>}
            <span>
              {boughtAt ? 'You paid' : tokens === undefined ? 'If you buy for' : 'You hold'} {usdSmall(amountUsd)}.{' '}
              {found ? inWords(found, last?.why, found.changes.filter((change) => !found.rights.includes(change))) : last ? 'No new check yet.' : `${unchecked(coin)}.`}
            </span>
            {boughtAt && <span>{COUNTED}</span>}
            <CoinType>{coinType}</CoinType>
          </>,
          ...(found?.sum ? { before: 'was', print: usdSmall(found.sum.amount), pen: found.sum.back, unit } : worth(last)),
          action: <>
            <Button variant="text" aria-label={`Stop watching ${symbol}`} onClick={() => onStop?.(coinType)}>Stop watching</Button>
            {newsOf(coin) && <Button variant="text" aria-label={`Close news about ${symbol}`} onClick={() => onClose?.(coinType)}>Close news</Button>}
            {boughtAt && <Button variant="text" aria-label={`Forget this purchase of ${symbol}`} onClick={() => onForget?.(coinType)}>Forget this purchase</Button>}
          </>,
        };
      })} />
    </>
  );
}

export function Watching() {
  const coins = useCoins()?.filter(({ on }) => on);
  const [progress, setProgress] = useState<Progress>();
  const run = useRef<AbortController>(null);
  const region = useRef<HTMLElement>(null);
  const check = useCallback(async (list: Coin[]) => {
    if (run.current || !list.length) return;
    const { signal } = (run.current = new AbortController());
    await checkCoins(list, { signal, onStep: (done) => setProgress({ done, all: list.length }) });
    if (signal.aborted) return;
    run.current = null;
    setProgress(undefined);
  }, []);
  // Before paint, so that the news line doesn't flash.
  useLayoutEffect(() => {
    setListed(true);
    return () => setListed(false);
  }, []);
  useEffect(() => {
    const old = (check: Snapshot | null) => !check || Date.now() - Date.parse(check.stamp.at) > SCREEN_STALE_MS;
    void check(readCoins().filter(({ on, was, now }) => on && old(now ?? was)));
    return () => {
      run.current?.abort();
      run.current = null;
    };
  }, [check]);
  const toList = () => region.current?.focus({ preventScroll: true });
  return (
    <section className="watching" aria-label="Watching" ref={region} tabIndex={-1}>
      <WatchingList coins={coins} progress={progress} onCheck={() => void check(coins ?? [])}
        onStop={(coinType) => { toList(); unwatch(coinType); }}
        onClose={(coinType) => { toList(); closeNews(coinType); }}
        onForget={(coinType) => { toList(); forget(coinType); }} />
    </section>
  );
}
