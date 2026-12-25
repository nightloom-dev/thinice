'use client';
// Наблюдение в этом браузере (ADR-0031): кнопка «Watch», строка новости под шапкой, вкладка Watching и «Since you bought».
// Проверяем, только когда страница открыта: фоновых проверок и уведомлений нет (LATER L-7), и мы так и пишем.
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SCREEN_STALE_MS } from '../../lib/thresholds';
import { Button } from '../ink/forms.tsx';
import { Log, type LogRow, NOT_CHECKED } from '../ink/lists.tsx';
import { count, inPen, usd, usdSmall } from '../ink/pen.ts';
import { Notice, Verdict } from '../ink/text.tsx';
import { Writing } from '../ink/writing.tsx';
import { CoinType, StampLabel, tokenHref, utc } from '../ui';
import { useBusy } from './busy';
import { checkCoins, compare, type Difference, inWords, newsOf, type Reports, settled, snapshot } from './checks';
import { closeNews, type Coin, forget, readCoins, type Snapshot, unwatch, useCoins, watch } from './store';

/** «Watch» и «Stop watching». Ждёт все три отчёта: с неполным снимком сравнивать было бы нечего. */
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

/** Сколько монет из списка изменилось и новость ещё не закрыта. */
export const useNews = () => (useCoins() ?? []).filter(newsOf).length;

/** Вкладка Watching на экране: новость уже стоит в её списке. По адресу не узнать: на чужом кошельке `?tab=watching` открывает другую вкладку. */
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

/** Строка под шапкой: одна новость за раз, закрыли — следующая. Пока человек тянет или печатает, строка не меняется. На вкладке Watching её нет. */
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
      {/* `::` в адресе бывает и закодированным, и нет. */}
      {decodeURIComponent(path) !== `/t/${coin.coinType}` && <Button size="sm" href={tokenHref(coin.coinType, coin.amountUsd)} prefetch={false}>See it</Button>}
      <Button size="sm" onClick={() => closeNews(coin.coinType)}>Close</Button>
    </>,
  };
  // Держит — это не сумма новой покупки: рядом на экране монеты «You sell first» показывает другую.
  const what = coin.boughtAt || coin.tokens !== undefined ? 'the tokens you hold' : usd(coin.amountUsd);
  return (
    <Writing answer={['news', coin.coinType, coin.symbol, ...changes, sum && inPen(sum.amount), sum && inPen(sum.back)].join(' ')} budgetMs={900}>
      {/* Второй блок сжимается, пока строка выезжает: у самой строки — отступы. */}
      <div data-ink="slide"><div>{sum ? <Notice {...line} {...sum}>for {what}, if you sell first.</Notice> : <Notice {...line} />}</div></div>
    </Writing>
  );
}

/** Подпись к сумме для узкого списка, где заголовков колонок нет. Нужна и у «Not checked»: иначе не видно, что не проверено. */
const unit = 'comes back if you sell first';
const worth = (check: Snapshot | null): Pick<LogRow, 'pen' | 'print' | 'unit'> => (check?.backUsd == null ? { print: NOT_CHECKED, unit } : { pen: check.backUsd, unit });
/** Проверки, с которой сравнивать, ещё не было. */
const unchecked = ({ boughtAt }: Coin) => (boughtAt ? 'Not checked since you bought' : 'Not checked yet');
/** Кошелёк не читаем: монеты могли продать или купить не здесь. */
const COUNTED = 'Only buys made on this site. Sales are not subtracted.';

/** «After you buy»: что показала первая проверка после покупки и что — последняя. */
export function Since({ coin }: { coin: Coin }) {
  const { coinType, amountUsd, boughtAt, was, now } = coin;
  const found = was && now && compare(was, now);
  const last = now ?? was;
  // Сумму узнали позже покупки: дата покупки к ней не относится.
  const late = boughtAt && was && was.backUsd !== null && Date.parse(was.stamp.at) > Date.parse(boughtAt);
  return (
    <section aria-label="What changed">
      <h2 className="print-row outs-head">{boughtAt ? 'Since you bought' : 'Since you started watching'}</h2>
      <Writing answer={was && now ? ['since', coinType, was.backUsd?.toFixed(), now.backUsd?.toFixed()].join(' ') : null} budgetMs={600}><Log rows={[
        {
          id: 'was', when: boughtAt ? utc(boughtAt) : was && utc(was.stamp.at), what: `You ${boughtAt ? 'paid' : 'looked at'} ${usd(amountUsd)}`,
          note: boughtAt && <>{COUNTED}{late && <> What comes back was first checked <time dateTime={was.stamp.at}>{utc(was.stamp.at)}</time>.</>}</>,
          ...(was && worth(was)), state: found?.sum && 'old', stood: true,
        },
        now && found
          ? { id: 'now', when: utc(now.stamp.at), what: inWords(found, now.why), ...worth(now), state: 'now' }
          : { id: 'now', what: was ? 'No new check yet' : unchecked(coin), state: 'next' },
      ]} /></Writing>
      <p className="fine">If you sell first. We check when you open this page. {last && <StampLabel stamp={last.stamp} />}</p>
    </section>
  );
}

interface Progress { done: number; all: number }

/** Что стало хуже и на скольких монетах. Порядок один у пера и у фразы под ним: права важнее суммы. */
function losses(found: (Difference | null | undefined)[]) {
  const worse = found.filter((one) => one?.worse).length;
  const less = found.filter((one) => one?.sum && one.sum.back < one.sum.amount).length;
  return [worse && `rights got worse on ${worse}`, less && `less comes back from ${less}`].filter((words) => words !== 0);
}

/** Список без сети. `coins` нет — браузер его ещё не прочитал. */
export function WatchingList({ coins, progress, onCheck, onStop, onClose, onForget }: {
  coins?: Coin[]; progress?: Progress; onCheck?: () => void;
  onStop?: (coinType: string) => void; onClose?: (coinType: string) => void; onForget?: (coinType: string) => void;
}) {
  if (!coins) return <Verdict title="Watching" say="reading the list" busy />;
  if (!coins.length) {
    return (
      <>
        <Verdict title="Watching" say="nothing yet" reason="This browser is not watching any coins. Open a coin and press Watch." />
        <div className="btns"><Button variant="primary" href="/check">Check a coin</Button></div>
      </>
    );
  }
  const rows = coins.map((coin) => ({ coin, last: coin.now ?? coin.was, found: coin.was && coin.now && compare(coin.was, coin.now) }));
  const changed = rows.filter(({ found }) => found?.changes.length).length;
  const quiet = rows.every(({ found }) => found && !found.changes.length && !found.gaps.length);
  const moves = rows.flatMap(({ found }) => (found?.sum ? [found.sum.back - found.sum.amount] : []));
  const difference = Math.round(moves.reduce((all, by) => all + by, 0));
  const less = moves.filter((by) => by < 0).length;
  const more = moves.length - less;
  // Есть и «меньше», и «больше»: называем потерю, а итог ниже — «in total», чтобы с ней не спорил.
  const say = losses(rows.map(({ found }) => found))[0] ?? (more ? `more comes back from ${more}` : changed ? `${changed} changed`
    : quiet ? 'all quiet' : progress ? 'checking them now' : rows.some(({ found }) => found) ? 'not fully checked' : 'no new check yet');
  // Все новости одной фразой, как в строке под шапкой: с закрытой новости, а не с первой проверки. Тогда числа с пером расходятся, и стоит «New».
  // Перо уже сказало то же самое — второй раз не пишем. Место под самую длинную фразу занято заранее (screens.css): кнопка под ней не прыгает.
  const news = coins.flatMap((coin) => newsOf(coin) ?? []);
  const named = losses(news).join(', ');
  const closed = coins.some(({ seen }) => seen);
  const told = !news.length || (named === say && !closed) ? 'The list is kept only in this browser.'
    : !named ? `${count(news.length, 'coin')} changed.` : closed ? `New: ${named}.` : `${named[0]!.toUpperCase()}${named.slice(1)}.`;
  return (
    <>
      <Verdict title={`Watching ${count(coins.length, 'coin')},`} say={say} busy={!changed && !quiet && !!progress}
        reason={difference === 0 ? told
          : <><b>{usd(Math.abs(difference))} {difference < 0 ? 'less' : 'more'}</b> comes back {less > 0 && more > 0 && 'in total '}than at first. {told}</>} />
      <div className="btns"><Button variant="primary" disabled={!!progress} onClick={onCheck}>Check now</Button></div>
      <p className="fine" role="status">{progress ? `Checking ${progress.done + 1} of ${progress.all}.` : 'We check when you open this page.'}</p>
      <Log head={['Last check', 'Coin', 'Comes back if you sell first']} rows={rows.map(({ coin, last, found }) => {
        const { coinType, symbol, amountUsd, tokens, boughtAt } = coin;
        return {
          id: coinType, when: last && utc(last.stamp.at), what: symbol, href: tokenHref(coinType, amountUsd),
          note: <>
            {!!found?.rights.length && <span className="print-row">{found.rights.join(' ')}</span>}
            <span>
              {boughtAt ? 'You paid' : tokens === undefined ? 'If you buy for' : 'You hold'} {usd(amountUsd)}.{' '}
              {found ? inWords(found, last?.why, found.changes.filter((change) => !found.rights.includes(change))) : last ? 'No new check yet.' : `${unchecked(coin)}.`}
            </span>
            {boughtAt && <span>{COUNTED}</span>}
            <CoinType>{coinType}</CoinType>
          </>,
          ...(found?.sum ? { before: 'was', print: usdSmall(found.sum.amount), pen: found.sum.back, unit } : worth(last)),
          action: <>
            <Button variant="text" aria-label={`Stop watching ${symbol}`} onClick={() => onStop?.(coinType)}>Stop watching</Button>
            {/* Строки под шапкой на этой вкладке нет: новость закрывают здесь. */}
            {newsOf(coin) && <Button variant="text" aria-label={`Close news about ${symbol}`} onClick={() => onClose?.(coinType)}>Close news</Button>}
            {boughtAt && <Button variant="text" aria-label={`Forget this purchase of ${symbol}`} onClick={() => onForget?.(coinType)}>Forget this purchase</Button>}
          </>,
        };
      })} />
    </>
  );
}

/** Вкладка Watching: открыли — проверяем то, что устарело; остальное — по кнопке. */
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
  // До отрисовки: строка новости не мелькает.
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
  /** Нажатая кнопка исчезнет: фокус переходит на список, а страница стоит на месте. */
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
