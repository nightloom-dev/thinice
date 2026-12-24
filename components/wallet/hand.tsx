import { CRACKING_LOSS_PCT, DEFAULT_AMOUNT_USD, EXIT_VOLUME_PCT, GRID_MIN_USD, QUEUE_PRESETS_PCT, WALLET_IS_MARKET_PCT } from '../../lib/thresholds';
import type { Position, WalletReport } from '../../src/contracts';
import { type Holding, HoldingsTable } from '../ink/lists';
import { count, iceState, sharePct } from '../ink/pen';
import { Verdict } from '../ink/text';
import { WalletCard } from '../snapshot/dialog';
import { CoinType, tokenHref } from '../ui';
import { whose } from './tabs';

function loss({ note, paperUsd, handUsd }: Position, own: boolean): string {
  if (note === 'This wallet is the market') {
    return `${whose(own)} is the market: ${own ? 'your' : 'its'} own sale drops the price by more than ${WALLET_IS_MARKET_PCT}%`;
  }
  if (note) return note;
  // The price and the quote come from different sources, so the difference can be positive.
  const gained = ((handUsd - paperUsd) * 100) / paperUsd;
  if (Math.abs(gained) <= CRACKING_LOSS_PCT) return 'Sells close to its paper price';
  return `Sells for ${Math.round(Math.abs(gained)).toLocaleString('en-US')}% ${gained > 0 ? 'more' : 'less'} than on paper`;
}

/** At EXIT_VOLUME_PCT of the daily volume per day. Not below GRID_MIN_USD, which the curve doesn't cover. */
function exitDays({ note, paperUsd, volume24hUsd }: Position): string | undefined {
  if (!volume24hUsd || note === 'no exit market' || paperUsd < GRID_MIN_USD) return undefined;
  const days = Math.ceil(paperUsd / ((volume24hUsd * EXIT_VOLUME_PCT) / 100));
  return days > 1 ? `Takes ${days.toLocaleString('en-US')} days to sell` : undefined;
}

/** The same limit as "1% of supply sells" on the token screen. */
const share = ({ supplyPct }: Position) =>
  (supplyPct != null && supplyPct >= QUEUE_PRESETS_PCT[2] ? `Holds ${sharePct(supplyPct)} of supply` : undefined);

const why = (position: Position, own: boolean) =>
  [loss(position, own), exitDays(position), share(position)].filter(Boolean).join('\n');

const BLANK: Holding[] = [1, 2, 3, 4, 5].map((id) => ({ id: `${id}`, token: '\u00a0', address: <code>{'\u00a0'}</code>, why: '\u00a0' }));

const NO_PRICE = 'No price or no exit quote right now';

export function Hand({ report, own }: { report?: WalletReport; own: boolean }) {
  const { paperUsd = 0, handUsd = 0, positions = [], unpriced = [] } = report ?? {};
  const row = (coinType: string, symbol: string) => ({
    id: coinType, token: symbol, address: <CoinType>{coinType}</CoinType>, href: tokenHref(coinType, DEFAULT_AMOUNT_USD),
  });
  const skipped = `${count(unpriced.length, 'coin')} not checked`;
  const unchecked: Holding[] = unpriced.map(({ coinType, symbol }) => ({ ...row(coinType, symbol), why: NO_PRICE }));
  const rows: Holding[] = [
    ...positions.map((position) => ({
      ...row(position.coinType, position.symbol), paperUsd: position.paperUsd, handUsd: position.handUsd, why: why(position, own),
    })),
    ...(unchecked.length > 1 ? [{ id: 'unchecked', token: skipped, why: NO_PRICE, coins: unchecked }] : unchecked),
  ];

  return (
    <>
      {!report ? <Verdict title={whose(own)} say="reading the coins" busy reason="Each coin is checked against its own pools." />
        : positions.length === 0 ? (
          <Verdict title={whose(own)} say={unpriced.length > 0 ? 'not checked' : 'nothing to sell'}
            reason={unpriced.length > 0 ? `${skipped}: no price or no exit quote right now.` : 'No positions worth more than $1 found.'} />
        ) : (
          <Verdict long title={<>{whose(own)}{' '}<br />shows</>} amount={paperUsd} back={handUsd}
            state={iceState(paperUsd, handUsd, unpriced.length > 0)}
            reason={<>
              if {own ? 'you sell' : 'it sells'} everything now.
              {iceState(paperUsd, handUsd) !== 'holds' && ' The rest only exists on the screen.'}
              {unpriced.length > 0 && ` ${skipped} ${unpriced.length === 1 ? 'is' : 'are'} not in these sums.`}
            </>} />
        )}
      <p className="fine">
        Each coin is priced as if sold on its own. LP positions, staking and lending are not counted.
      </p>
      {(!report || rows.length > 0) && <HoldingsTable rows={report ? rows : BLANK} waiting={!report} />}
      {positions.some(exitDays) && <p className="fine">Days to sell: at {EXIT_VOLUME_PCT}% of the coin’s daily volume a day.</p>}
      {report && positions.length > 0 && <WalletCard address={report.address} />}
    </>
  );
}
