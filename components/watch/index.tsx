'use client';
// Наблюдение в этом браузере (ADR-0031): кнопка «Watch», строка новости под шапкой, вкладка Watching и «Since you bought».
// Проверяем, только когда страница открыта: фоновых проверок и уведомлений нет (LATER L-7), и мы так и пишем.
import { useCallback, useEffect, useRef, useState } from 'react';
import { SCREEN_STALE_MS } from '../../lib/thresholds';
import { Button } from '../ink/forms.tsx';
import { Log, type LogRow, NOT_CHECKED } from '../ink/lists.tsx';
import { count, usd, usdSmall } from '../ink/pen.ts';
import { Notice, Verdict } from '../ink/text.tsx';
import { StampLabel, tokenHref, utc } from '../ui';
import { checkCoins, compare, inWords, newsOf, type Reports, settled, snapshot } from './checks';
import { closeNews, type Coin, readCoins, type Snapshot, unwatch, useCoins, watch } from './store';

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

/** Строка под шапкой: одна новость за раз, закрыли — следующая. */
export function News() {
  const coin = useCoins()?.find(newsOf);
  if (!coin) return null;
  const { changes, sum } = newsOf(coin)!;
  const line = {
    title: `${coin.symbol}: ${changes.join(' ')}`,
    actions: <>
      <Button size="sm" href={tokenHref(coin.coinType, coin.amountUsd)} prefetch={false}>See it</Button>
      <Button size="sm" onClick={() => closeNews(coin.coinType)}>Close</Button>
    </>,
  };
  return sum ? <Notice {...line} {...sum} /> : <Notice {...line} />;
}

const worth = ({ backUsd }: Snapshot): Pick<LogRow, 'pen' | 'print'> => (backUsd === null ? { print: NOT_CHECKED } : { pen: backUsd });

/** «After you buy»: что было при покупке и что показала последняя проверка. */
export function Since({ coin: { amountUsd, boughtAt, was, now } }: { coin: Coin }) {
  const found = now && compare(was, now);
  // При покупке сумму не посчитали и взяли из более поздней проверки: дата покупки к ней не относится.
  const late = boughtAt && was.backUsd !== null && Date.parse(was.stamp.at) > Date.parse(boughtAt);
  return (
    <section aria-label="What changed">
      <h2 className="print-row outs-head">{boughtAt ? 'Since you bought' : 'Since you started watching'}</h2>
      <Log rows={[
        {
          id: 'was', when: utc(boughtAt ?? was.stamp.at), what: boughtAt ? `You paid ${usd(amountUsd)}` : `You looked at ${usd(amountUsd)}`,
          note: late && `What comes back was first checked ${utc(was.stamp.at)}.`, ...worth(was), state: found?.sum && 'old',
        },
        now && found
          ? { id: 'now', when: utc(now.stamp.at), what: inWords(found, now.why), ...worth(now), state: 'now' }
          : { id: 'now', what: 'No new check yet', state: 'next' },
      ]} />
      <p className="fine">If you sell first. We check when you open this page. <StampLabel stamp={(now ?? was).stamp} /></p>
    </section>
  );
}

interface Progress { done: number; all: number }

/** Список без сети. `coins` нет — браузер его ещё не прочитал. */
export function WatchingList({ coins, progress, onCheck, onStop }: {
  coins?: Coin[]; progress?: Progress; onCheck?: () => void; onStop?: (coinType: string) => void;
}) {
  if (!coins) return <Verdict title="Watching" say="reading the list" busy />;
  if (!coins.length) {
    return <Verdict title="Watching" say="nothing yet" reason="This browser is not watching any coins. Open a coin and press Watch." />;
  }
  const rows = coins.map((coin) => ({ coin, found: coin.now && compare(coin.was, coin.now) }));
  const changed = rows.filter(({ found }) => found?.changes.length).length;
  const quiet = rows.every(({ found }) => found && !found.changes.length && !found.gaps.length);
  const difference = Math.round(rows.reduce((all, { found }) => all + (found?.sum ? found.sum.back - found.sum.amount : 0), 0));
  const say = changed ? `${changed} changed` : quiet ? 'all quiet' : progress ? 'checking them now'
    : rows.some(({ found }) => found) ? 'not fully checked' : 'no new check yet';
  return (
    <>
      <Verdict title={`Watching ${count(coins.length, 'coin')},`} say={say} busy={!changed && !quiet && !!progress}
        reason={difference === 0 ? 'The list is kept only in this browser.'
          : <><b>{usd(Math.abs(difference))} {difference < 0 ? 'less' : 'more'}</b> comes back than at first. The list is kept only in this browser.</>} />
      <div className="btns"><Button variant="primary" disabled={!!progress} onClick={onCheck}>Check now</Button></div>
      <p className="fine" role="status">{progress ? `Checking ${progress.done + 1} of ${progress.all}.` : 'We check when you open this page.'}</p>
      <Log head={['Last check', 'Coin', 'Comes back if you sell first']} rows={rows.map(({ coin: { coinType, symbol, amountUsd, tokens, boughtAt, was, now }, found }) => ({
        id: coinType, when: utc((now ?? was).stamp.at), what: symbol, href: tokenHref(coinType, amountUsd),
        note: <>
          <span>{boughtAt ? 'You paid' : tokens === undefined ? 'If you buy for' : 'You hold'} {usd(amountUsd)}. {found ? inWords(found, now?.why) : 'No new check yet.'}</span>
          <code>{coinType}</code>
        </>,
        ...(found?.sum ? { print: usdSmall(found.sum.amount), pen: found.sum.back } : worth(now ?? was)),
        action: <Button size="sm" aria-label={`Stop watching ${symbol}`} onClick={() => onStop?.(coinType)}>Stop</Button>,
      }))} />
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
  useEffect(() => {
    const old = ({ on, was, now }: Coin) => on && Date.now() - Date.parse((now ?? was).stamp.at) > SCREEN_STALE_MS;
    void check(readCoins().filter(old));
    return () => {
      run.current?.abort();
      run.current = null;
    };
  }, [check]);
  return (
    <section className="watching" aria-label="Watching" ref={region} tabIndex={-1}>
      <WatchingList coins={coins} progress={progress} onCheck={() => void check(coins ?? [])}
        // Строка исчезнет вместе с кнопкой: фокус переходит на список.
        onStop={(coinType) => { region.current?.focus(); unwatch(coinType); }} />
    </section>
  );
}
