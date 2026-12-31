'use client';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { reasons, unfinished } from '../facts/holders.tsx';
import { LINK_NOTE, LINK_WORDS, sinceYesterday } from '../facts/links.ts';
import { capital, Explorer, NOT_CHECKED, sentence, short } from '../facts/parts.tsx';
import { Button } from '../ink/forms.tsx';
import { ScenarioList } from '../ink/lists.tsx';
import { backText, inPen, lossText, sharePct, shortAddress, usd } from '../ink/pen.ts';
import { Verdict } from '../ink/text.tsx';
import { phraseMs } from '../ink/wait.tsx';
import { WalletMap } from '../ink/wallets.tsx';
import { Writing } from '../ink/writing.tsx';
import { type Exit, exitOf, soldOf } from '../safe.ts';
import { model, NO_DECIMALS, OUT_OF_RANGE, type Sale, type ScreenState, toTokens } from '../token-screen/model.ts';
import { useReports } from '../token-screen/reports.ts';
import { useOpened } from '../top-bar/opened';
import { CoinType, tokenHref } from '../ui';
import { isWhole, type MapSeller, mapSellers, soldRaw, walletGroups, whoSells } from './model.ts';

const NOBODY: ReadonlySet<string> = new Set();
const BEFORE = 'if price returns to where it was before you bought';
/** Matches the 24-hour note written by lib/clusters.ts. */
const DAY_GAP = / ?(The 24-hour change may be incomplete[^.]*)\.?/;
/** In seconds, how long the pools and the wallets usually take. The pools are the first third of the line. */
const wait = { usual: [2.5, 9], marks: [0.3, 1] };
/** As many as there usually are. */
const EMPTY = ['first', 'second', 'third'].map((id) => ({ id, label: '\u00a0' }));
const penMs = { headline: 700, map: 1_200, change: 400 };

export function MapScreen({ coinType, amountUsd }: { coinType: string; amountUsd: number }) {
  const { state, retry } = useReports(coinType, amountUsd);
  const [sold, setSold] = useState<ReadonlySet<string> | null>(null);
  return <MapView coinType={coinType} state={state} sold={sold} onSold={setSold} onRetry={() => { setSold(null); retry(); }} />;
}

interface Props {
  coinType: string;
  state: ScreenState;
  /** null: the user hasn't chosen yet. */
  sold: ReadonlySet<string> | null;
  onSold: (sold: ReadonlySet<string>) => void;
  onRetry: () => void;
}

export function MapView({ coinType, state, sold: picked, onSold, onRetry }: Props) {
  // The phrase counts these, not the pressed ones: it changes once the pen has finished.
  const [written, setWritten] = useState<ReadonlySet<string> | null>(null);
  const { clusters, curve, token, amountUsd } = state;
  const m = model(state);
  const { counted, curves, decimals, dead } = m;
  const sellers = useMemo(() => (clusters.data ? mapSellers(clusters.data) : []), [clusters.data]);
  const groups = useMemo(() => walletGroups(sellers), [sellers]);
  const asked = !clusters.data && !clusters.error;
  const waiting = m.valueLoading || (!counted && !clusters.error);
  const unchecked = clusters.error?.message ?? (counted?.check.status === 'unknown' ? counted.check.detail : undefined);

  const coins = (raw: bigint) => (raw === 0n ? 0 : decimals === null ? NaN : toTokens(String(raw), decimals));
  /** A bound is never above the amount behind a smaller sale; `beside` is the one in the phrase. */
  const backAfter = (who: ReadonlySet<string>, beside?: Sale): Sale => {
    const tokens = coins(soldRaw(sellers, who));
    return { ...(curves ? m.capped(exitOf(curves, amountUsd, tokens, m.tvlUsd), tokens, beside && [beside]) : { usd: null }), tokens };
  };
  const everyone = (list: MapSeller[]) => new Set(list.flatMap(({ wallets }) => wallets));
  const linked = sellers.filter(({ group }) => group?.kind === 'linked');
  const sold = dead ? NOBODY : picked ?? everyone(linked.slice(0, 1));
  const told = written ?? sold;

  const rows = sellers.map((seller) => ({ id: seller.id, label: capital(seller.pen), who: everyone([seller]) }));
  if (sellers.length > 1) rows.push({ id: 'all', label: 'All big sellers', who: everyone(sellers) });
  const active = sellers.filter(({ wallets }) => wallets.some((address) => sold.has(address)));
  const whole = active.every((seller) => isWhole(seller, sold));
  let chosen: string | null = null;
  if (whole && active.length === 1) chosen = active[0]!.id;
  else if (whole && active.length === sellers.length && active.length) chosen = 'all';

  const press = (address: string) => {
    const next = new Set(sold);
    if (!next.delete(address)) next.add(address);
    onSold(next);
  };

  const said = backAfter(told);
  const { usd: back, atMost } = said;
  const rowBack = (sum: Exit) => (sum.usd !== null && sum.atMost ? backText(sum.usd, true) : sum.usd);
  const symbol = m.info?.symbol || coinType.split('::').at(-1)!;
  useOpened({
    what: 'Buying', text: `${symbol} for ${usd(amountUsd)}`, back: m.unsellable ? 0 : dead || waiting ? undefined : rowBack({ usd: back, atMost }) ?? undefined,
    coin: { coinType, symbol, amountUsd }, own: true,
  });
  const { words, wallets } = whoSells(sellers, told);
  const sumOf = (sum: number) => <><b>{lossText(sum / amountUsd - 1, atMost)}</b> of your {usd(amountUsd)}{m.info?.symbol && ` in ${m.info.symbol}`} {BEFORE} and {wallets === 0 ? 'nobody sells' : wallets === 1 ? 'it sells' : 'they sell'} before you.</>;
  const missing = curve.error?.message ?? (wallets > 0 && decimals === null ? NO_DECIMALS : OUT_OF_RANGE);
  const phrase = (): { title: ReactNode; say: string | null; reason: ReactNode; breakEven?: number; atMost?: boolean; again?: boolean } => {
    if (dead) return { title: 'Whoever sells first,', say: 'no way out', reason: m.unsellable ? token.data!.sellable.detail : curve.error!.message };
    if (waiting) {
      return clusters.data ? { title: words, say: null, reason: 'Measuring the pools.' }
        : { title: <>Checking<br />the wallets,</>, say: null, reason: 'Who sent the first money to each wallet, and when it bought.' };
    }
    if (unchecked !== undefined && !sellers.length) return { title: 'Linked wallets,', say: 'not checked', reason: unchecked, again: true };
    if (counted && !counted.clusters.length && !wallets && unchecked === undefined) {
      return {
        title: <>{counted.analysedWallets} wallets<br />checked,</>, say: 'no links found', again: back === null,
        reason: back === null ? `${NOT_CHECKED}: how much comes back. ${missing}` : <>{backText(back, atMost)} comes back, {sumOf(back)}</>,
      };
    }
    if (back === null) return { title: words, say: 'not checked', reason: missing, again: true };
    return { title: words, say: `${inPen(backText(back, atMost))} back`, atMost, reason: sumOf(back), breakEven: back > 0 ? (amountUsd / back - 1) * 100 : undefined };
  };
  const { again, ...verdict } = phrase(), busy = verdict.say === null;
  const awaited = asked ? 'looking for links between them' : 'counting what comes back';
  const empty = clusters.data?.clusters.filter((c) => BigInt(c.tokens) === 0n).length ?? 0;
  const detail = clusters.data?.check.detail ?? '';
  const rest = detail.replace(DAY_GAP, '');
  let method: string[] = [];
  if (detail && detail !== verdict.reason) method = unchecked === undefined ? reasons(rest) : unfinished(rest, clusters.data!.clusters);
  const gap = unchecked === undefined ? [] : method.splice(0, 2);
  // The check counts all groups together: next to one of several it would read as that group's number.
  const dayGap = detail.match(DAY_GAP)?.[1];
  const lastGroup = sellers.findLastIndex(({ group }) => group);
  const incomplete = dayGap && `${dayGap}${clusters.data!.clusters.length > 1 ? ' across all groups' : ''}.`;

  const worthOf = (tokens: number) => ({ paper: m.paperUsd(tokens), sold: curves ? soldOf(curves, tokens, m.tvlUsd) : { usd: null } });

  return (
    <div className="holders">
      <div className="check">
        <div className="main" aria-live="polite">
          {/* One key for every choice of wallets: after a press the amount is right at once. */}
          <Writing answer={busy ? awaited : `map ${coinType} ${amountUsd}${again ? ' not checked' : ''}`} waits={busy} keep
            cssMs={busy ? phraseMs : undefined} budgetMs={penMs.headline}>
            <Verdict {...verdict} wait={{ say: awaited, line: { ...wait, got: busy ? Number(!m.valueLoading) + Number(!asked) : 2 } }} />
          </Writing>
          {again && <div className="btns after"><Button size="sm" onClick={() => { setWritten(null); onRetry(); }}>Try again</Button></div>}
        </div>
        {!dead && (sellers.length > 0 || asked) && (
          <div className="outs" aria-busy={asked || undefined}>
            <p className="outs-head print-row">If they sell before you</p>
            <ScenarioList label="Who sells before you" value={chosen} onChange={(id) => onSold(id === chosen ? NOBODY : rows.find((row) => row.id === id)!.who)}
              items={asked ? EMPTY : rows.map(({ id, label, who }) => ({ id, label, back: waiting ? undefined : rowBack(backAfter(who, said)) }))} />
            {sellers.length > 0 && (
              <div className="btns cross-out" role="group" aria-labelledby="cross-out">
                <p id="cross-out" className="print-base">Cross out:</p>
                {linked.length > 0 && <Button size="sm" onClick={() => onSold(everyone(linked))}>All linked wallets</Button>}
                <Button size="sm" onClick={() => onSold(NOBODY)}>Nobody</Button>
              </div>
            )}
          </div>
        )}
      </div>
      {asked && <div className="map-wait" />}
      {sellers.length > 0 && (
        // Includes the 0.1 s margin of Writing.
        <Writing answer={['map', coinType, ...groups.map(({ note }) => note), ...sold].join(' ')} budgetMs={written ? penMs.change : penMs.map} onDone={() => setWritten(sold)}>
          <WalletMap groups={groups} sold={sold} written={written} onPress={dead ? undefined : press} />
        </Writing>
      )}
      {/* Under the map, however high it gets. */}
      {!asked && <div className="btns after"><Button variant="primary" href={tokenHref(coinType, amountUsd)} prefetch={false}>Check the trade</Button></div>}
      {(dead || !waiting) && sellers.map((seller, i) => (
        <Fragment key={seller.id}>
          <Proof seller={seller} worth={dead ? undefined : worthOf(coins(seller.tokens))} decimals={decimals} supply={m.info?.supply} />
          {i === lastGroup && incomplete && <p className="fine">{incomplete}</p>}
          {i === lastGroup && sellers.some(({ group }) => group?.links.length) && <p className="fine">{LINK_NOTE}</p>}
        </Fragment>
      ))}
      {empty > 0 && <p className="fine">{empty} {empty === 1 ? 'group holds' : 'groups hold'} nothing now.</p>}
      {gap.length > 0 && <p className="fine">{sentence(gap.join('. '))}</p>}
      {method.length > 0 && (
        <details>
          <summary>How we link wallets</summary>
          <p className="fine">{sentence(method.join('. '))}</p>
        </details>
      )}
      {!asked && <p className="fine map-coin">{m.info?.symbol ?? 'Token'}: <Explorer kind="coin" id={coinType}><CoinType>{coinType}</CoinType></Explorer></p>}
    </div>
  );
}

/** missing: the coin can't be sold, no amounts. */
function Proof({ seller: { group, wallets, supplyPct, title: sells, pen, known }, worth, decimals, supply }: { seller: MapSeller; worth?: { paper: number | null; sold: Exit }; decimals: number | null; supply?: string | null }) {
  const count = wallets.length;
  /** NaN without decimals. */
  const sum = (usd: number | null, print: (usd: number) => string) => (usd === null || Number.isNaN(usd) ? NOT_CHECKED : print(usd));
  const who = sells.replace(/ sells?\b/, '').replace(/^The/, 'the');
  let title = `What we know about ${who}`;
  let why = ['Not in any linked group we found'];
  if (group) {
    why = [...new Set(group.links.map(({ type }) => capital(LINK_WORDS[type])))];
    if (group.kind === 'linked') title = `What links ${count} wallets`;
    else if (count > 1) title = `What links ${who}`;
    if (!why.length) why = [count === 1 ? 'No linked wallets found' : NOT_CHECKED];
  }
  return (
    <section className="two proof" aria-label={capital(pen)}>
      <div>
        <h3 className="print-row">{title}</h3>
        <ul className="why print-text">{why.map((words) => <li key={words}>{words}</li>)}</ul>
        {known && (
          <p className="fine">
            {known.scannedAt ? 'Largest holder' : 'Largest among analysed wallets'}:{' '}
            <Explorer kind="account" id={known.address}>{shortAddress(known.address)}</Explorer> holds {sharePct(known.supplyPct)} of supply.
          </p>
        )}
        <details>
          <summary>Addresses ({count})</summary>
          <ul>{wallets.map((address) => <li key={address}><Explorer kind="account" id={address}>{shortAddress(address)}</Explorer></li>)}</ul>
        </details>
      </div>
      <div>
        <h3 className="print-row">What {who} {count === 1 ? 'is' : 'are'} doing now</h3>
        <ul className="why print-text facts-2">
          <li><span>Still {count === 1 ? 'holds' : 'hold'}</span><b>{sharePct(supplyPct)} of supply</b></li>
          {worth && <li><span>On paper</span><b>{sum(worth.paper, short)}</b></li>}
          {worth && <li><span>If sold at once</span><b>{sum(worth.sold.usd, (usd) => backText(usd, worth.sold.atMost))}</b></li>}
          <li><span>Change</span><b>{group ? `${count === 1 ? 'Holds' : 'Hold'} ${sinceYesterday(group.netChange24h, decimals, supply)}` : NOT_CHECKED}</b></li>
        </ul>
      </div>
    </section>
  );
}
