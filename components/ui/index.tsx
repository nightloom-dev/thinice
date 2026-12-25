// Общие слова, суммы, адреса и подвал экранов. Вид — части components/ink/ (ADR-0031).
import Link from 'next/link';
import { Fragment } from 'react';
import type { Stamp, Status, Verdict } from '../../src/contracts';
import { shortAddress, usd, usdSmall } from '../ink/pen.ts';

/** Слова статусов и вердиктов: на всех экранах одни и те же. */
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

/** «Ice holds up to»: вниз до доллара — безопасную сумму нельзя завышать. */
export const usdFloor = (n: number) => usd(Math.floor(n));

/** Доллары с центами, если они есть: «$333.33». Для сумм, которые подписывают. */
export const usdCents = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

// Точная котировка ответила null: причины для цифры и для ползунка общие.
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
/** Кто продаёт раньше вас. Число — доля выпуска из «Customize scenario». `wallets` — сколько кошельков в связанной группе. */
export const sellsFirst = (id: Seller, analysedOnly = false, wallets?: number) => (typeof id === 'number' ? `${id}% of supply sells first`
  : id === 'holder' && analysedOnly ? 'the largest holder among analysed wallets sells first'
    : id === 'linked' && wallets ? `${wallets} ${SELLS_FIRST.linked}` : SELLS_FIRST[id]);
/** Подпись главной суммы. */
export const outcomeText = (id: Seller, analysedOnly = false, holding = false, wallets?: number) =>
  holding && id === 'you' ? 'If you sell now' : `If ${holding ? '' : 'price returns to where it was before you bought and '}${sellsFirst(id, analysedOnly, wallets)}`;

export const tokenHref = (coinType: string, amountUsd: number) => `/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`;
export const mapHref = (coinType: string, amountUsd: number) => `/t/${encodeURIComponent(coinType)}/map?amount=${amountUsd}`;
/** Сумма из такого адреса; её нет или это не сумма — undefined. */
export const readAmount = (asked: unknown) => (Number.isFinite(Number(asked)) && Number(asked) > 0 ? Number(asked) : undefined);

/** Время в UTC, чтобы сервер и браузер нарисовали одно и то же. */
export const utc = (at: string) => `${at.slice(0, 16).replace('T', ' ')} UTC`;

/** День снимка, тоже в UTC: «24 Dec 2026». */
export const day = (at: string) =>
  new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Разделитель в строке источника. Неразрывный пробел держит точку у прошлого слова: новая строка с неё не начинается. */
export const DOT = '\u00a0· ';

/** «источник · время». */
export function StampLabel({ stamp }: { stamp: Stamp }) {
  return (
    <span className="stamp">
      {stamp.source}{DOT}<time dateTime={stamp.at}>{utc(stamp.at)}</time>
    </span>
  );
}

/** Тип монеты целиком. Не помещается — переносится перед «::», а не посреди имени; длинный адрес рвётся внутри. */
export const typeParts = (type: string) => type.split('::').map((part, i) => <Fragment key={i}>{i > 0 && <><wbr />::</>}{part}</Fragment>);

/** «0x555f…5010::sonic::SONIC»: модуль и имя целиком. Короткий адрес, «0x2», остаётся как есть. */
export const shortType = (type: string) => type.replace(/0x[0-9a-f]{10,}/gi, (address) => shortAddress(address));

/** Тип монеты коротко, полный — в `title`. */
export function CoinType({ children: type }: { children: string }) {
  return <code title={type}>{typeParts(shortType(type))}</code>;
}

export function Footer() {
  return (
    <footer className="foot">
      <p>Not an official Lofi product. Not financial advice. <Link href="/privacy">Privacy</Link></p>
      <div>Market data by <a href="https://www.geckoterminal.com">GeckoTerminal</a></div>
    </footer>
  );
}
