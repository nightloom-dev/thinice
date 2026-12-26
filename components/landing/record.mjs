// `node components/landing/record.mjs <site URL>` writes wallet.json. Don't edit the numbers by hand, run
// this again; it takes a minute and a half.
/* global process, fetch, URL, URLSearchParams, setTimeout */
import { writeFileSync } from 'node:fs';
import { exitOf } from '../safe.ts';

const base = process.argv[2];
if (!base) throw new Error('usage: node components/landing/record.mjs <base url>');
const address = '0x1668ad69cc4ac889ce0c317ee21d7ff7dd57a698c7d41fea966b216f6bda34c9';

async function ask(route, query) {
  const response = await fetch(new URL(`/api/${route}?${new URLSearchParams(query)}`, base));
  const body = await response.json();
  if (!response.ok) throw new Error(`/api/${route} ${Object.values(query)}: ${response.status} ${JSON.stringify(body)}`);
  return body;
}

/** The same formula as "Holding" on the token screen. */
async function sellLast({ coinType: type, amount, handUsd }) {
  const refuse = (why) => new Error(`${type}: ${why}. Not written, wait a minute and run again`);
  const { check, clusters: [group] } = await ask('clusters', { type });
  // A launchpad is never checked; any other unknown without groups is a source failure and doesn't mean "no groups".
  if (!group && check.status === 'unknown' && !check.detail.startsWith('Launchpad')) throw refuse(check.detail);
  if (!group || BigInt(group.tokens) === 0n) return { lastUsd: handUsd };

  const { rights: { token: { decimals } }, liquidity: { tvlUsd, feeCheck } } = await ask('token', { type });
  if (decimals === null) throw refuse('decimals are not read');
  // a bound from a zero TVL would be too low
  if (!(tvlUsd > 0)) throw refuse(`no money in the pools: ${feeCheck.detail}`);
  const curves = await ask('curve', { type });
  const coins = (raw) => Number(raw) / 10 ** decimals;
  // Checked only in part, so there may be more linked wallets: the amount is an upper bound.
  const more = group.kind === 'linked' && check.status === 'unknown';
  const { usd, atMost } = exitOf(curves, 0, coins(group.tokens), tvlUsd, { holding: coins(amount), more });
  // handUsd is a quote and this amount comes from the curve, so it can end up higher.
  return usd !== null && usd < handUsd ? { lastUsd: usd, atMost } : { lastUsd: handUsd };
}

const { paperUsd, handUsd, stamp, unpriced, ...report } = await ask('wallet', { address });
if (!(handUsd < paperUsd)) throw new Error(`nothing to show, not written: ${paperUsd} on paper, ${handUsd} in hand`);
const positions = [];
for (const position of report.positions) {
  const { coinType, symbol, paperUsd: onPaper, handUsd } = position;
  const coin = { coinType, symbol, paperUsd: onPaper, handUsd };
  if (onPaper * 100 >= paperUsd) {
    await new Promise((done) => setTimeout(done, 15_000));   // the source allows about 5 requests per minute
    Object.assign(coin, await sellLast(position));
  }
  positions.push(coin);
}
const lastUsd = positions.reduce((sum, coin) => sum + (coin.lastUsd ?? coin.handUsd), 0);
const atMost = positions.some((coin) => coin.atMost);
writeFileSync(new URL('wallet.json', import.meta.url),
  `${JSON.stringify({ address, paperUsd, handUsd, lastUsd, atMost, positions, unpriced: unpriced.length, stamp })}\n`);
