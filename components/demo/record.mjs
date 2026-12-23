// Снимок для примера на старте: `node components/demo/record.mjs <адрес сайта>` пишет snapshot.json из ответов
// наших маршрутов как есть. Числа руками не правим — перезаписываем этим же скриптом.
/* global process, fetch, URL */
import { writeFileSync } from 'node:fs';

const base = process.argv[2];
if (!base) throw new Error('usage: node components/demo/record.mjs <base url>');
const coinType = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';

const answers = {};
// Порядок важен: clusters берёт пулы из кэша /api/token, curve — размер группы из кэша clusters.
for (const route of ['token', 'clusters', 'curve']) {
  const response = await fetch(new URL(`/api/${route}?type=${encodeURIComponent(coinType)}`, base));
  const body = await response.json();
  if (!response.ok) throw new Error(`/api/${route}: ${response.status} ${JSON.stringify(body)}`);
  answers[route] = body;
}
const unknown = [answers.clusters.check, answers.token.sellable, ...answers.token.rights.checks].filter((c) => c.status === 'unknown');
if (unknown.length || !answers.token.liquidity.candles?.length) {
  throw new Error(`incomplete, not written: ${JSON.stringify(unknown)} candles=${answers.token.liquidity.candles?.length ?? 0}`);
}
// Переводы между кошельками пример не показывает, а это большая часть ответа: в бандл главной их не берём.
for (const cluster of answers.clusters.clusters) cluster.links = [];
writeFileSync(new URL('snapshot.json', import.meta.url), `${JSON.stringify({ coinType, amountUsd: 1000, ...answers })}\n`);
