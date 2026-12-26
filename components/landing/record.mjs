// Настоящий кошелёк для «You’re rich, on paper»: `node components/landing/record.mjs <адрес сайта>` пишет wallet.json из ответа
// /api/wallet. Адрес — пример «A wallet» из smart-input. Числа руками не правим — перезаписываем этим же скриптом.
/* global process, fetch, URL */
import { writeFileSync } from 'node:fs';

const base = process.argv[2];
if (!base) throw new Error('usage: node components/landing/record.mjs <base url>');
const address = '0x1668ad69cc4ac889ce0c317ee21d7ff7dd57a698c7d41fea966b216f6bda34c9';

const response = await fetch(new URL(`/api/wallet?address=${address}`, base));
const report = await response.json();
if (!response.ok) throw new Error(`/api/wallet: ${response.status} ${JSON.stringify(report)}`);
const { paperUsd, handUsd, stamp } = report;
if (!(handUsd < paperUsd)) throw new Error(`nothing to show, not written: ${paperUsd} on paper, ${handUsd} in hand`);
// Сделки и ошибки раздел не показывает, а это почти весь ответ. От монет без цены нужен только счёт.
const positions = report.positions.map(({ coinType, symbol, paperUsd, handUsd }) => ({ coinType, symbol, paperUsd, handUsd }));
writeFileSync(new URL('wallet.json', import.meta.url),
  `${JSON.stringify({ address, paperUsd, handUsd, positions, unpriced: report.unpriced.length, stamp })}\n`);
