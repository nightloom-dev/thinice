// Настоящий кошелёк для «You’re rich, on paper»: `node components/landing/record.mjs <адрес сайта>` пишет wallet.json из ответа
// /api/wallet и второй суммы — «if you sell last». Адрес — пример «A wallet» из smart-input. Числа руками не правим —
// перезаписываем этим же скриптом. Идёт полторы минуты.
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

/** Сколько вернётся за монеты кошелька, если раньше продаст самая тяжёлая группа: та же формула, что «Holding» на экране монеты. */
async function sellLast({ coinType: type, amount, handUsd }) {
  const refuse = (why) => new Error(`${type}: ${why}. Not written, wait a minute and run again`);
  const { check, clusters: [group] } = await ask('clusters', { type });
  // Лаунчпад не проверяем вообще, а другой unknown без групп — отказ источника: «групп нет» он не значит.
  if (!group && check.status === 'unknown' && !check.detail.startsWith('Launchpad')) throw refuse(check.detail);
  if (!group || BigInt(group.tokens) === 0n) return { lastUsd: handUsd };

  const { rights: { token: { decimals } }, liquidity: { tvlUsd, feeCheck } } = await ask('token', { type });
  if (decimals === null) throw refuse('decimals are not read');
  if (!(tvlUsd > 0)) throw refuse(`no money in the pools: ${feeCheck.detail}`);   // предел от нулевого TVL занижен
  const curves = await ask('curve', { type });
  const coins = (raw) => Number(raw) / 10 ** decimals;
  // Связанные кошельки проверены не до конца: их не меньше найденных, и сумма — предел, как `uncounted` на экране монеты.
  const more = group.kind === 'linked' && check.status === 'unknown';
  const { usd, atMost } = exitOf(curves, 0, coins(group.tokens), tvlUsd, { holding: coins(amount), more });
  // `handUsd` — котировка, вторая сумма — кривая: разойтись они могут и вверх.
  return usd !== null && usd < handUsd ? { lastUsd: usd, atMost } : { lastUsd: handUsd };
}

const { paperUsd, handUsd, stamp, unpriced, ...report } = await ask('wallet', { address });
if (!(handUsd < paperUsd)) throw new Error(`nothing to show, not written: ${paperUsd} on paper, ${handUsd} in hand`);
// Сделки и ошибки раздел не показывает, а это почти весь ответ. От монет без цены нужен только счёт.
const positions = [];
for (const position of report.positions) {
  const { coinType, symbol, paperUsd: onPaper, handUsd } = position;
  const coin = { coinType, symbol, paperUsd: onPaper, handUsd };
  // Тоньше сотой доли полосы — без второй суммы: такие монеты раздел показывает одним отрезком (isThin в rich.tsx).
  if (onPaper * 100 >= paperUsd) {
    await new Promise((done) => setTimeout(done, 15_000));   // источник пускает около 5 запросов в минуту
    Object.assign(coin, await sellLast(position));
  }
  positions.push(coin);
}
const lastUsd = positions.reduce((sum, coin) => sum + (coin.lastUsd ?? coin.handUsd), 0);
// Есть хоть один предел — итог тоже предел (ADR-0037).
const atMost = positions.some((coin) => coin.atMost);
writeFileSync(new URL('wallet.json', import.meta.url),
  `${JSON.stringify({ address, paperUsd, handUsd, lastUsd, atMost, positions, unpriced: unpriced.length, stamp })}\n`);
