// Примитивы экранов. Цвета и отступы — app/globals.css. Остальные блоки web собираются из этих частей.
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { GRID_MIN_USD } from '../../lib/thresholds.ts';
import type { Check, Explanation, Stamp, Status, Verdict } from '../../src/contracts';

type Tone = Verdict['level'] | 'unknown';
type BadgeKind = Status | Verdict['level'] | 'error';

// У каждого вида есть слово по умолчанию: цвет без слова собрать нельзя.
export const BADGES: Record<BadgeKind, { tone: Tone; word: string }> = {
  ok: { tone: 'solid', word: 'OK' },
  warn: { tone: 'cracking', word: 'Warning' },
  danger: { tone: 'broken', word: 'Danger' },
  unknown: { tone: 'unknown', word: 'Unknown' },
  solid: { tone: 'solid', word: 'Safe' },
  cracking: { tone: 'cracking', word: 'Thin ice' },
  broken: { tone: 'broken', word: 'Danger' },
  error: { tone: 'unknown', word: 'Source error' },
};

// Льдина целая, с трещиной, расколотая — залиты цветом; нет данных — пунктир без льдины.
const ICE = {
  solid: { name: 'solid', path: 'M8 1.5 14 5v6l-6 3.5L2 11V5z' },
  cracking: { name: 'crack', path: 'M7 2.1 8 1.5 14 5v6l-6 3.5L2 11V5l4-2.3L5.5 7l3 2L7 12.5 10 8.5 7 6.5z' },
  broken: { name: 'broken', path: 'M6 2.7 2 5v6l4 2.3L5 10l2-2-2-2zM10 2.7 14 5v6l-4 2.3L9 10l2-2-2-2z' },
};

/** Значок льда: цвет даёт класс `.ic`; next/og классов не видит и берёт цвет текста. */
export function IceIcon({ tone }: { tone: Tone }) {
  if (tone === 'unknown') {
    return (
      <svg className="ic" width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" strokeDasharray="2.5 2" />
        <path d="M6 6.5a2 2 0 1 1 2.8 1.8c-.5.3-.8.6-.8 1.2M8 11.5v.1" />
      </svg>
    );
  }
  return (
    <svg className={`ic ${ICE[tone].name}`} width="1em" height="1em" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d={ICE[tone].path} />
    </svg>
  );
}

/** Доллары без центов: «$20,000». */
export const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** Как `usd`, но ненулевую сумму меньше доллара не показывает как «$0». */
export const usdSmall = (n: number) => (n > 0 && n < 1 ? 'under $1' : usd(n));

/** «Ice holds up to»: вниз до доллара — безопасную сумму нельзя завышать. */
export const usdFloor = (n: number) => usd(Math.floor(n));

/** Доллары с центами, если они есть: «$333.33». Для сумм, которые подписывают. */
export const usdCents = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** Ответ depthUsd словами: null — глубже сетки, 0 — цена падает раньше первой её точки (ADR-0012). */
export const depthText = (depth: number | null, gridTopUsd: number) =>
  depth === null ? `over ${usd(gridTopUsd)}` : depth === 0 ? `under ${usd(GRID_MIN_USD)}` : `≈ ${usd(depth)}`;

// Точная котировка ответила null: причины для цифры и для ползунка общие.
export const NO_SELL_ROUTE = 'The exact quote found no sell route for this amount.';
export const NO_QUEUE_QUOTE = 'The exact quote could not price this sale.';

const SELLS_FIRST = {
  you: 'you sell first',
  linked: 'linked wallets sell first',
  holder: 'the largest holder sells first',
  all: 'all of them sell first',
};
/** Подпись главной суммы: кто продаёт раньше вас. Число — доля выпуска из «Customize scenario». */
export const outcomeText = (id: keyof typeof SELLS_FIRST | number, analysedOnly = false, holding = false) =>
  holding && id === 'you' ? 'If you sell now' : `If ${holding ? '' : 'price returns to where it was before you bought and '}${typeof id === 'number' ? `${id}% of supply is sold first`
    : id === 'holder' && analysedOnly ? 'the largest holder among analysed wallets sells first' : SELLS_FIRST[id]}`;

/** Потеря в «comes back −99%»: ненулевую меньше процента не показываем как 0. */
export const lossText = (sumUsd: number, amountUsd: number) => {
  const pct = Math.max(0, (1 - sumUsd / amountUsd) * 100);
  return pct > 0 && pct < 1 ? '<1' : String(Math.round(pct));
};

export const tokenHref = (coinType: string, amountUsd: number) => `/t/${encodeURIComponent(coinType)}?amount=${amountUsd}`;

/** `word` заменяет слово, но не убирает его: у обещаний свои статусы (SPEC §8.2). */
export function Badge({ kind, word }: { kind: BadgeKind; word?: Explanation['claims'][number]['status'] | 'Can be sold' | 'Can’t be sold' | 'Not checked' | 'No way out' }) {
  const { tone, word: fallback } = BADGES[kind];
  return (
    // Отступ и размер иконки — здесь, в em: next/og классов не видит, а значок на картинке карточки тот же.
    <span className={`badge tone-${tone}`} style={{ alignItems: 'center', gap: '0.25em' }}>
      <IceIcon tone={tone} />
      {word ?? fallback}
    </span>
  );
}

/** Время в UTC, чтобы сервер и браузер нарисовали одно и то же. */
export const utc = (at: string) => `${at.slice(0, 16).replace('T', ' ')} UTC`;

/** «источник · время». */
export function StampLabel({ stamp }: { stamp: Stamp }) {
  return (
    <span className="stamp">
      {stamp.source} · <time dateTime={stamp.at}>{utc(stamp.at)}</time>
    </span>
  );
}

/** Блок экрана. `stamp` нет, пока данные грузятся или источник не ответил. */
export function Card({ title, stamp, children }: { title: string; stamp?: Stamp; children: ReactNode }) {
  return (
    <section className="card" aria-label={title}>
      <header className="card-head">
        <h2>{title}</h2>
        {stamp && <StampLabel stamp={stamp} />}
      </header>
      {children}
    </section>
  );
}

export function Skeleton({ label }: { label: string }) {
  return (
    <div className="skeleton" role="status">
      <span>Loading {label}…</span>
      <div className="skeleton-line" />
      <div className="skeleton-line" />
    </div>
  );
}

/** Вместо цифр: `unknown` — проверить не удалось, `error` — источник не ответил. Причина обязательна. */
export function Notice({ kind, reason, children }: { kind: 'unknown' | 'error'; reason: string; children?: ReactNode }) {
  return (
    <div className="notice" role="status">
      <Badge kind={kind} />
      <p>{reason}</p>
      {children}
    </div>
  );
}

/** Итог проверки: значок со словом и пояснение; `unknown` — причиной. */
export function CheckNotice({ check }: { check: Pick<Check, 'status' | 'detail'> }) {
  if (check.status === 'unknown') return <Notice kind="unknown" reason={check.detail} />;
  return (
    <div className="notice">
      <Badge kind={check.status} />
      <p>{check.detail}</p>
    </div>
  );
}

export function Button({ primary = false, ...props }: Omit<ComponentProps<'button'>, 'className'> & { primary?: boolean }) {
  return <button type="button" {...props} className={primary ? 'button button-primary' : 'button'} />;
}

/** Ссылка в виде кнопки: ведёт на другую страницу или скачивает файл. */
export function ButtonLink({ primary = false, ...props }: Omit<ComponentProps<'a'>, 'className'> & { primary?: boolean }) {
  return <a {...props} className={primary ? 'button button-primary' : 'button'} />;
}

export function Footer() {
  return (
    <footer className="foot">
      <p>Not an official Lofi product. Not financial advice. <Link href="/privacy">Privacy</Link></p>
      <div>Market data by <a href="https://www.geckoterminal.com">GeckoTerminal</a></div>
    </footer>
  );
}
