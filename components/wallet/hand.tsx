import { CRACKING_LOSS_PCT, DEFAULT_AMOUNT_USD, EXIT_VOLUME_PCT, GRID_MIN_USD, QUEUE_PRESETS_PCT, WALLET_IS_MARKET_PCT } from '../../lib/thresholds';
import type { PaperPosition, Position } from '../../src/contracts';
import { Button } from '../ink/forms';
import { type Holding, HoldingsTable } from '../ink/lists';
import { count, iceState, sharePct, usd } from '../ink/pen';
import { Verdict } from '../ink/text';
import { Blank, phraseMs } from '../ink/wait';
import { Writing } from '../ink/writing';
import { WalletCard } from '../snapshot/dialog';
import { CoinType, tokenHref } from '../ui';
import { type Answer, handOf } from './report';
import { whose } from './tabs';

const isMarket = (own: boolean) =>
  `${whose(own)} is the market: ${own ? 'your' : 'its'} own sale drops the price by more than ${WALLET_IS_MARKET_PCT}%`;

function loss({ note, paperUsd, handUsd }: Position, own: boolean): string {
  if (note === 'This wallet is the market') return isMarket(own);
  if (note) return note;
  // The price and the quote come from different sources, so the difference can be positive.
  const gained = ((handUsd - paperUsd) * 100) / paperUsd;
  if (Math.abs(gained) <= CRACKING_LOSS_PCT) return 'Sells close to its paper price';
  return `Sells for ${Math.round(Math.abs(gained)).toLocaleString('en-US')}% ${gained > 0 ? 'more' : 'less'} than on paper`;
}

/** At EXIT_VOLUME_PCT of the daily volume per day. Not below GRID_MIN_USD, which the curve doesn't cover. */
const daysOf = ({ paperUsd, volume24hUsd }: PaperPosition) =>
  (!volume24hUsd || paperUsd < GRID_MIN_USD ? 0 : Math.ceil(paperUsd / ((volume24hUsd * EXIT_VOLUME_PCT) / 100)));
const exitDays = (coin: PaperPosition) => (daysOf(coin) > 1 ? `Takes ${daysOf(coin).toLocaleString('en-US')} days to sell` : undefined);

/** The same limit as "1% of supply sells" on the token screen. */
const share = ({ supplyPct }: PaperPosition) =>
  (supplyPct != null && supplyPct >= QUEUE_PRESETS_PCT[2] ? `Holds ${sharePct(supplyPct)} of supply` : undefined);

const lines = (...said: (string | undefined)[]) => said.filter(Boolean).join('\n');
const why = (position: Position, own: boolean) =>
  lines(loss(position, own), position.note === 'no exit market' ? undefined : exitDays(position), share(position));
/** What can stand there at most. Likely to be the market: the holder of a large share, or of a coin that hardly trades. */
const room = (coin: PaperPosition, own: boolean) =>
  lines(share(coin) || daysOf(coin) > 30 ? isMarket(own) : 'Sells for 99% more than on paper', exitDays(coin), share(coin));

const BLANK: Holding[] = [1, 2, 3, 4, 5].map((id) => ({ id: `${id}`, token: '\u00a0', address: <code>{'\u00a0'}</code>, waiting: true, room: '\u00a0\n\u00a0' }));

const NO_PRICE = 'No price or no exit quote right now';

/** In seconds, how long the coins and their quotes usually take, and where on the line the coins are. */
const wait = { usual: [1, 1.5], marks: [0.4, 1] };
/** In ms. When all comes at once, the pen begins with the headline. */
const penMs = { headline: 700, tableAfter: 300 };

export function Hand({ address, own, onRetry, ...answer }: Answer & { address?: string; own: boolean; onRetry?: () => void }) {
  const { report, error, coins, positions = [], unpriced = [] } = answer;
  const hand = handOf(answer), sold = hand?.positions ?? positions, skipped = hand?.unpriced ?? unpriced;
  // The order on the paper stays. Only an older report can have other coins.
  const listed = coins && (!hand || sold.every((one) => coins.some(({ coinType }) => coinType === one.coinType))) ? coins : sold;
  const none = (hand ?? coins) !== undefined && listed.length === 0, done = none || hand !== undefined;
  const paperUsd = hand?.paperUsd ?? coins?.reduce((sum, coin) => sum + coin.paperUsd, 0);

  const row = (coinType: string, symbol: string) => ({
    id: coinType, token: symbol, address: <CoinType>{coinType}</CoinType>, href: tokenHref(coinType, DEFAULT_AMOUNT_USD),
  });
  const unchecked = (coins: typeof skipped): Holding[] => {
    const rows = coins.map(({ coinType, symbol }) => ({ ...row(coinType, symbol), why: NO_PRICE }));
    return rows.length > 1 ? [{ id: 'unchecked', token: `${count(rows.length, 'coin')} not checked`, why: NO_PRICE, coins: rows }] : rows;
  };
  const rows: Holding[] = !hand && !coins ? BLANK : [
    ...listed.map((coin) => {
      const position = sold.find(({ coinType }) => coinType === coin.coinType);
      return {
        // Without a quote neither sum counts, as in a report that comes in one piece.
        ...row(coin.coinType, coin.symbol), paperUsd: hand ? position?.paperUsd : (position ?? coin).paperUsd, handUsd: position?.handUsd, waiting: !position && !hand,
        why: position ? why(position, own) : hand && NO_PRICE, room: coins && room(coin, own),
      };
    }),
    ...unchecked(skipped.filter(({ coinType }) => !listed.some((coin) => coin.coinType === coinType))),
  ];
  const missing = `${count(skipped.length, 'coin')} not checked`;
  const sells = `if ${own ? 'you sell' : 'it sells'} everything now.`, rest = ' The rest only exists on the screen.', left = 'not in these sums.';

  return (
    <>
      <Writing className="in-hand" answer={done ? `in hand ${address} ${none ? '' : `${usd(paperUsd!)} ${usd(hand!.handUsd)}`}` : `reading ${address}`} waits={!done} keep
        cssMs={done ? undefined : phraseMs} budgetMs={penMs.headline}>
        {none ? (
          <Verdict title={whose(own)} say={skipped.length > 0 ? 'not checked' : 'nothing to sell'}
            reason={skipped.length > 0 ? `${missing}: no price or no exit quote right now.` : 'No positions worth more than $1 found.'} />
        ) : (
          <Verdict long title={whose(own)} verb="shows" amount={paperUsd} back={hand?.handUsd} room={`−50% ${sells}${rest} 100 coins not checked are ${left}`}
            state={hand && iceState(hand.paperUsd, hand.handUsd, skipped.length > 0)}
            wait={{ say: 'reading the coins', next: 'The coins first, then what each of them sells for.', line: { ...wait, got: hand ? 2 : Number(!!coins) } }}
            reason={<>
              {sells}{(!hand || iceState(hand.paperUsd, hand.handUsd) !== 'holds') && rest}
              {!hand && !coins ? <> <Blank like="10 coins" /> not checked are {left}</> : skipped.length > 0 && <> <span className="ti-nowrap">{count(skipped.length, 'coin')}</span> not checked {skipped.length === 1 ? 'is' : 'are'} {left}</>}
            </>} />
        )}
      </Writing>
      <p className="fine">
        Each coin is priced as if sold on its own. LP positions, staking and lending are not counted.
      </p>
      {rows.length > 0 && <HoldingsTable rows={rows} afterMs={coins ? undefined : penMs.tableAfter} />}
      {listed.some((coin) => exitDays(coin) && sold.find(({ coinType }) => coinType === coin.coinType)?.note !== 'no exit market')
        && <p className="fine">Days to sell: at {EXIT_VOLUME_PCT}% of the coin’s daily volume a day.</p>}
      {!none && (report ? <WalletCard address={report.address} /> : error && (
        <>
          <p className="fine" role="status">The trades were not read, and the card to share needs them. {error.message}</p>
          <div className="btns"><Button onClick={onRetry}>Try again</Button></div>
        </>
      ))}
    </>
  );
}
