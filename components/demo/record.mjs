// Снимок настоящих монет для примера на старте и лендинга: `node components/demo/record.mjs <адрес сайта>` пишет
// snapshot.json из ответов наших маршрутов. Числа руками не правим — перезаписываем этим же скриптом.
/* global process, fetch, URL, setTimeout */
import { writeFileSync } from 'node:fs';

const base = process.argv[2];
if (!base) throw new Error('usage: node components/demo/record.mjs <base url>');
// Первая — LOFI: её показывают пример и падение на лендинге.
const coinTypes = [
  '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  '0xa99b8952d4f7d947ea77fe0ecdcc9e5fc0bcab2841d6e2a5aa00c3044e5544b5::navx::NAVX',
  '0xee962a61432231c2ede6946515beb02290cb516ad087bb06a731e922b2a5f57a::us::US',
  '0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP',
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
  for (const cluster of clusters.clusters) {
    cluster.links = [];
    cluster.wallets = cluster.wallets.filter((address) => address === clusters.largestHolder?.address);
    delete cluster.members;
  }
  coins.push({ coinType, token, curve, clusters, sells });
}
writeFileSync(new URL('snapshot.json', import.meta.url), `${JSON.stringify(coins)}\n`);
