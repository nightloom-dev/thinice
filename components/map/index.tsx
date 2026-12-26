'use client';
// Карта кошельков: нажатый продаёт раньше тебя, сумма во фразе считается из кривой в браузере, без сети (DESIGN.md «Map»).
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { reasons, unfinished } from '../facts/holders.tsx';
import { LINK_NOTE, LINK_WORDS, sinceYesterday } from '../facts/links.ts';
import { capital, Explorer, NOT_CHECKED, sentence, short } from '../facts/parts.tsx';
import { Button } from '../ink/forms.tsx';
import { ScenarioList } from '../ink/lists.tsx';
import { backText, inPen, lossText, sharePct, shortAddress, usd } from '../ink/pen.ts';
import { Verdict } from '../ink/text.tsx';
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
/** Оговорка проверки к изменению за сутки (`lib/clusters.ts`). */
const DAY_GAP = / ?(The 24-hour change may be incomplete[^.]*)\.?/;

export function MapScreen({ coinType, amountUsd }: { coinType: string; amountUsd: number }) {
  const { state, retry } = useReports(coinType, amountUsd);
  const [sold, setSold] = useState<ReadonlySet<string> | null>(null);
  return <MapView coinType={coinType} state={state} sold={sold} onSold={setSold} onRetry={() => { setSold(null); retry(); }} />;
}

interface Props {
  coinType: string;
  state: ScreenState;
  /** Адреса тех, кто продаёт раньше пользователя. `null` — он ещё никого не выбирал: вычеркнута крупнейшая связанная группа. */
  sold: ReadonlySet<string> | null;
  onSold: (sold: ReadonlySet<string>) => void;
  onRetry: () => void;
}

export function MapView({ coinType, state, sold: picked, onSold, onRetry }: Props) {
  // Кто вычеркнут на карте. Фраза считает по ним, а не по нажатым: пока перо пишет, она о прежних и меняется один раз, в конце.
  const [written, setWritten] = useState<ReadonlySet<string> | null>(null);   // null — перо ещё не обвело группы
  const { clusters, curve, token, amountUsd } = state;
  const m = model(state);
  const { counted, curves, decimals, dead } = m;
  const sellers = useMemo(() => (clusters.data ? mapSellers(clusters.data) : []), [clusters.data]);
  const groups = useMemo(() => walletGroups(sellers), [sellers]);   // укладка кругов дорогая: одна на отчёт
  const waiting = m.valueLoading || (!counted && !clusters.error);
  const unchecked = clusters.error?.message ?? (counted?.check.status === 'unknown' ? counted.check.detail : undefined);

  const coins = (raw: bigint) => (raw === 0n ? 0 : decimals === null ? NaN : toTokens(String(raw), decimals));
  /** Предел за сеткой кривой не выше суммы за меньшей продажей на том же экране (ADR-0037): `beside` — та, что во фразе. */
  const backAfter = (who: ReadonlySet<string>, beside?: Sale): Sale => {
    const tokens = coins(soldRaw(sellers, who));
    return { ...(curves ? m.capped(exitOf(curves, amountUsd, tokens, m.tvlUsd), tokens, beside && [beside]) : { usd: null }), tokens };
  };
  const everyone = (list: MapSeller[]) => new Set(list.flatMap(({ wallets }) => wallets));
  const linked = sellers.filter(({ group }) => group?.kind === 'linked');
  // Группы идут от крупнейшей, проданных среди них нет: первая — та же, с которой открывается экран токена.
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
  const phrase = (): { title: string; say: string; busy?: boolean; reason: ReactNode; breakEven?: number; atMost?: boolean; again?: boolean } => {
    if (dead) return { title: 'Whoever sells first,', say: 'no way out', reason: m.unsellable ? token.data!.sellable.detail : curve.error!.message };
    if (waiting) {
      return clusters.data ? { title: words, say: 'counting what comes back', busy: true, reason: 'Measuring the pools.' }
        : { title: 'Checking the wallets,', say: 'looking for links between them', busy: true, reason: 'Who sent the first money to each wallet, and when it bought.' };
    }
    if (unchecked !== undefined && !sellers.length) return { title: 'Linked wallets,', say: 'not checked', reason: unchecked, again: true };
    if (counted && !counted.clusters.length && !wallets && unchecked === undefined) {
      return {
        title: `${counted.analysedWallets} wallets checked,`, say: 'no links found', again: back === null,
        reason: back === null ? `${NOT_CHECKED}: how much comes back. ${missing}` : <>{backText(back, atMost)} comes back, {sumOf(back)}</>,
      };
    }
    if (back === null) return { title: words, say: 'not checked', reason: missing, again: true };
    return { title: words, say: `${inPen(backText(back, atMost))} back`, atMost, reason: sumOf(back), breakEven: back > 0 ? (amountUsd / back - 1) * 100 : undefined };
  };
  const { again, ...verdict } = phrase();
  const empty = clusters.data?.clusters.filter((c) => BigInt(c.tokens) === 0n).length ?? 0;
  // Проверка не закончена — это и причина видны сразу, теми же словами, что в строке Holders; как искали связи — под заголовком,
  // который раскрывают: без долей, они уже стоят у групп, и без оговорки про сутки, она — под группами.
  const detail = clusters.data?.check.detail ?? '';
  const rest = detail.replace(DAY_GAP, '');
  let method: string[] = [];
  if (detail && detail !== verdict.reason) method = unchecked === undefined ? reasons(rest) : unfinished(rest, clusters.data!.clusters);
  const gap = unchecked === undefined ? [] : method.splice(0, 2);
  // Проверка считает кошельки всех групп вместе: у одной из нескольких её число читалось бы как число этой группы.
  const dayGap = detail.match(DAY_GAP)?.[1];
  const lastGroup = sellers.findLastIndex(({ group }) => group);
  const incomplete = dayGap && `${dayGap}${clusters.data!.clusters.length > 1 ? ' across all groups' : ''}.`;

  const worthOf = (tokens: number) => ({ paper: m.paperUsd(tokens), sold: curves ? soldOf(curves, tokens, m.tvlUsd) : { usd: null } });

  return (
    <div className="holders">
      <div className="check">
        <div className="main" aria-live="polite">
          <Verdict {...verdict} />
          {again && <div className="btns after"><Button size="sm" onClick={() => { setWritten(null); onRetry(); }}>Try again</Button></div>}
        </div>
        {/* Выйти нельзя — сумм выхода нет нигде на экране. */}
        {!dead && (sellers.length > 0 || (!clusters.data && !clusters.error)) && (
          <div className="outs">
            <p className="outs-head print-row">If they sell before you</p>
            <ScenarioList label="Who sells before you" value={chosen} onChange={(id) => onSold(id === chosen ? NOBODY : rows.find((row) => row.id === id)!.who)}
              items={rows.map(({ id, label, who }) => ({ id, label, back: waiting ? undefined : rowBack(backAfter(who, said)) }))} />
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
      {!clusters.data && !clusters.error && <div className="map-wait" />}
      {sellers.length > 0 && (
        // Кружки по порядку покупки, кольца групп и первые кресты — 1,2 с; дальше вычеркнуть кошельки — 0,5 с вместе с запасом Writing
        // в 0,1 с (docs/design/MOTION.md).
        <Writing answer={['map', coinType, ...groups.map(({ note }) => note), ...sold].join(' ')} budgetMs={written ? 400 : 1_200} onDone={() => setWritten(sold)}>
          <WalletMap groups={groups} sold={sold} written={written} onPress={dead ? undefined : press} />
        </Writing>
      )}
      <div className="btns after"><Button variant="primary" href={tokenHref(coinType, amountUsd)} prefetch={false}>Check the trade</Button></div>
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
      <p className="fine map-coin">{m.info?.symbol ?? 'Token'}: <Explorer kind="coin" id={coinType}><CoinType>{coinType}</CoinType></Explorer></p>
    </div>
  );
}

/** Почему кошельки связаны и что они делают сейчас. `worth` — на бумаге и если продать разом; нет его — выхода нет, суммы не показываем. */
function Proof({ seller: { group, wallets, supplyPct, title: sells, pen, known }, worth, decimals, supply }: { seller: MapSeller; worth?: { paper: number | null; sold: Exit }; decimals: number | null; supply?: string | null }) {
  const count = wallets.length;
  /** Без decimals сумма — NaN. */
  const sum = (usd: number | null, print: (usd: number) => string) => (usd === null || Number.isNaN(usd) ? NOT_CHECKED : print(usd));
  /** Имя группы — из события, «390 linked wallets sell». */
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
