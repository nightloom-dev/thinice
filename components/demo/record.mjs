// `node components/demo/record.mjs <site URL>` writes snapshot.json. Don't edit the numbers by hand, run this again.
/* global process, fetch, URL, setTimeout */
import { writeFileSync } from 'node:fs';

const base = process.argv[2];
if (!base) throw new Error('usage: node components/demo/record.mjs <base url>');
// LOFI is first: the example and the fall on the landing page use it.
const coinTypes = [
  '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  '0x76cb819b01abed502bee8a702b4c2d547532c12f25001c9dea795a5e631c26f1::fud::FUD',
  '0x5d1f47ea69bb0de31c313d7acf89b890dbb8991ea8e03c6c355171f84bb1ba4a::turbos::TURBOS',
  '0x0a48f85a3905cfa49a652bdb074d9e9fabad27892d54afaa5c9e0adeb7ac3cdf::swarm_network_token::SWARM_NETWORK_TOKEN',
];

const coins = [];
for (const [i, coinType] of coinTypes.entries()) {
  if (i) await new Promise((done) => setTimeout(done, 15_000));   // the source allows about 5 requests per minute
  const answers = {};
  // The order matters: clusters takes the pools from the /api/token cache, curve takes
  // the group size from the clusters cache.
  for (const route of ['token', 'clusters', 'curve']) {
    const response = await fetch(new URL(`/api/${route}?type=${encodeURIComponent(coinType)}`, base));
    const body = await response.json();
    if (!response.ok) throw new Error(`/api/${route} ${coinType}: ${response.status} ${JSON.stringify(body)}`);
    answers[route] = body;
  }
  const { token, curve, clusters } = answers;
  const unknown = [clusters.check, token.sellable, ...token.rights.checks].filter((c) => c.status === 'unknown');
  if (i === 0 && unknown.length) throw new Error(`incomplete, not written: ${JSON.stringify(unknown)}`);

  const sells = (clusters.clusters.find((c) => c.kind === 'linked')?.members ?? [])
    .map((m) => BigInt(m.tokens)).filter((tokens) => tokens > 0n).sort((a, b) => (a < b ? -1 : 1)).map(String);
  // Not shown on the pages. A holder from the group stays: model() looks for it in wallets.
  delete token.liquidity.candles;
  if (i) token.rights.token.iconUrl = null;   // for FUD it is a 12 KB picture inside the URL
  for (const cluster of clusters.clusters) {
    cluster.links = [];
    cluster.wallets = cluster.wallets.filter((address) => address === clusters.largestHolder?.address);
    delete cluster.members;
  }
  coins.push({ coinType, token, curve, clusters, sells });
}
writeFileSync(new URL('snapshot.json', import.meta.url), `${JSON.stringify(coins)}\n`);
