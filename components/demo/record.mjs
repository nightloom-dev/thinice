// Снимок настоящих монет для примера на старте и лендинга: `node components/demo/record.mjs <адрес сайта>` пишет
// snapshot.json из ответов наших маршрутов. Числа руками не правим — перезаписываем этим же скриптом.
/* global process, fetch, URL, setTimeout */
import { writeFileSync } from 'node:fs';

const base = process.argv[2];
if (!base) throw new Error('usage: node components/demo/record.mjs <base url>');
// Первая — LOFI: её показывают пример и падение на лендинге. Остальные — чтобы на $2,000 суммы заметно расходились,
// причины были разные, а последняя монета держала.
const coinTypes = [
  '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  '0x76cb819b01abed502bee8a702b4c2d547532c12f25001c9dea795a5e631c26f1::fud::FUD',
  '0x5d1f47ea69bb0de31c313d7acf89b890dbb8991ea8e03c6c355171f84bb1ba4a::turbos::TURBOS',
  '0x0a48f85a3905cfa49a652bdb074d9e9fabad27892d54afaa5c9e0adeb7ac3cdf::swarm_network_token::SWARM_NETWORK_TOKEN',
];

const coins = [];
for (const [i, coinType] of coinTypes.entries()) {
  if (i) await new Promise((done) => setTimeout(done, 15_000));   // источник пускает около 5 запросов в минуту
  const answers = {};
  // Порядок важен: clusters берёт пулы из кэша /api/token, curve — размер группы из кэша clusters.
  for (const route of ['token', 'clusters', 'curve']) {
    const response = await fetch(new URL(`/api/${route}?type=${encodeURIComponent(coinType)}`, base));
    const body = await response.json();
    if (!response.ok) throw new Error(`/api/${route} ${coinType}: ${response.status} ${JSON.stringify(body)}`);
    answers[route] = body;
  }
  const { token, curve, clusters } = answers;
  const unknown = [clusters.check, token.sellable, ...token.rights.checks].filter((c) => c.status === 'unknown');
  // У остальных «не проверено» — тоже ответ, лендинг его показывает.
  if (i === 0 && unknown.length) throw new Error(`incomplete, not written: ${JSON.stringify(unknown)}`);

  // Остатки крупнейшей связанной группы: по ним лендинг продаёт кошельки по одному.
  const sells = (clusters.clusters.find((c) => c.kind === 'linked')?.members ?? [])
    .map((m) => BigInt(m.tokens)).filter((tokens) => tokens > 0n).sort((a, b) => (a < b ? -1 : 1)).map(String);
  // Свечи, переводы и адреса страницы не показывают, а это почти весь ответ: в бандл /check их не берём.
  // Держателя из группы оставляем: model() ищет его в wallets.
  delete token.liquidity.candles;
  if (i) token.rights.token.iconUrl = null;   // лендинг значков не рисует, а у FUD это картинка на 12 КБ прямо в адресе
  for (const cluster of clusters.clusters) {
    cluster.links = [];
    cluster.wallets = cluster.wallets.filter((address) => address === clusters.largestHolder?.address);
    delete cluster.members;
  }
  coins.push({ coinType, token, curve, clusters, sells });
}
writeFileSync(new URL('snapshot.json', import.meta.url), `${JSON.stringify(coins)}\n`);
