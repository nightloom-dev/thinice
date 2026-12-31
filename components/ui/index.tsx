import { Fragment } from 'react';
import type { Status, Verdict } from '../../src/contracts';
import { shortAddress, usd, usdSmall } from '../ink/pen.ts';

export const BADGES: Record<Status | Verdict['level'], { word: string }> = {
  ok: { word: 'OK' },
  warn: { word: 'Warning' },
  danger: { word: 'Danger' },
  unknown: { word: 'Unknown' },
  solid: { word: 'Safe' },
  cracking: { word: 'Thin ice' },
  broken: { word: 'Danger' },
};

export { usd, usdSmall };

/** Rounded down: a safe amount must not be overstated. */
export const usdFloor = (n: number) => usd(Math.floor(n));

export const usdCents = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export const NO_SELL_ROUTE = 'The exact quote found no sell route for this amount.';
export const NO_QUEUE_QUOTE = 'The exact quote could not price this sale.';

const SELLS_FIRST = {
  you: 'you sell first',
  linked: 'linked wallets sell first',
  holder: 'the largest holder sells first',
  all: 'all big sellers sell first',
  creator: 'the creator sells first',
  creatorWallet: 'the creator’s largest wallet sells first',
};
type Seller = keyof typeof SELLS_FIRST | number;
/** share: percent of supply. wallets: the size of the linked group. */
export const sellsFirst = (id: Seller, analysedOnly = false, wallets?: number) => (typeof id === 'number' ? `${id}% of supply sells first`
  : id === 'holder' && analysedOnly ? 'the largest holder among analysed wallets sells first'
    : id === 'linked' && wallets ? `${wallets} ${SELLS_FIRST.linked}` : SELLS_FIRST[id]);
const BEFORE_BOUGHT = 'price returns to where it was before you bought';
/** null: nobody to name. */
export const outcomeText = (id: Seller | null, analysedOnly = false, holding = false, wallets?: number) => {
  if (id === null) return holding ? 'If you sell now' : `If ${BEFORE_BOUGHT}`;
  return holding && id === 'you' ? 'If you sell now' : `If ${holding ? '' : `${BEFORE_BOUGHT} and `}${sellsFirst(id, analysedOnly, wallets)}`;
};

export const tokenHref = (coinType: string, amountUsd: number) => `/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`;
export const mapHref = (coinType: string, amountUsd: number) => `/t/${encodeURIComponent(coinType)}/map?amount=${amountUsd}`;
export const walletHref = (address: string) => `/w/${encodeURIComponent(address)}`;
export const tradeHref = (digest: string) => `/w/tx/${encodeURIComponent(digest)}`;
export const readAmount = (asked: unknown) => (Number.isFinite(Number(asked)) && Number(asked) > 0 ? Number(asked) : undefined);

/** In UTC, so that the server and the browser render the same. */
export const utc = (at: string) => `${at.slice(0, 16).replace('T', ' ')} UTC`;

export const day = (at: string) =>
  new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const DOT = '\u00a0· ';

export const typeParts = (type: string) => type.split('::').map((part, i) => <Fragment key={i}>{i > 0 && <><wbr />::</>}{part}</Fragment>);

export const shortType = (type: string) => type.replace(/0x[0-9a-f]{10,}/gi, (address) => shortAddress(address));

export function CoinType({ children: type }: { children: string }) {
  return <code title={type}>{typeParts(shortType(type))}</code>;
}

export { Footer } from './footer';
