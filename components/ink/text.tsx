'use client';
// Сумма и слова: печатью — что говорят, пером — сколько вернётся на самом деле (ADR-0031, DESIGN.md «Принцип»).
import { type CSSProperties, type ReactNode, useState } from 'react';
import { SLIDER_MAX_USD, SLIDER_MIN_USD } from '../../lib/thresholds.ts';
import { Pen, penWidth, Struck, Tick, useFonts } from './marks.tsx';
import { backText, crossAt, cx, growth, type Ice, iceState, inPen, lossText, penText, STROKE, usd } from './pen.ts';

/** Мелкое «back» после суммы пером. Пробел внутри: без него скринридер и копирование видят «$707back». */
export const Back = () => <span className="ti-back"> back</span>;

/**
 * Доллары, как их пишет человек: «2k», «$2,000», «1.5k», «2000$»; непонятное — NaN.
 * Похожий разбор в lib/resolve.ts — часть серверного модуля, экрану его брать нельзя (INV-20).
 */
export function parseUsd(typed: string): number {
  const [, digits, k] = /^\$?([\d.]+)(k?)\$?$/i.exec(typed.replace(/[,\s]/g, '')) ?? [];
  return Number(digits) * (k ? 1_000 : 1);
}
/** Набранная сумма в границах ползунка; непонятное — null. */
function readUsd(typed: string): number | null {
  const amount = Math.round(parseUsd(typed));
  return amount > 0 ? Math.min(SLIDER_MAX_USD, Math.max(SLIDER_MIN_USD, amount)) : null;
}

/** Сумма, которая правится на месте. `children` — как она выглядит, пока её не правят: обычно `Struck`. `readOnly` — править пока нельзя, фокус остаётся. */
export function Sum({ value, onChange, children, label = 'Amount', readOnly }: {
  value: number; onChange: (amountUsd: number) => void; children?: ReactNode; label?: string; readOnly?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const [refocus, setRefocus] = useState(false);   // закончили с клавиатуры — фокус обратно на сумму
  const finish = (save: boolean, byKey: boolean) => {
    setTyped(null);
    setRefocus(byKey);
    // Текст не тронули — сумма прежняя: в поле она округлена, а в Holding бывает и больше ползунка.
    const amount = save && typed !== null && typed !== usd(value) ? readUsd(typed) : null;
    if (amount !== null && amount !== value) onChange(amount);
  };
  if (typed === null) {
    return (
      <button type="button" className="sum" autoFocus={refocus} aria-label={`${label}, ${usd(value)}. Change`}
        aria-disabled={readOnly} onClick={() => { if (!readOnly) setTyped(usd(value)); }}>{children ?? usd(value)}</button>
    );
  }
  return (
    <input className="sum-in" autoFocus inputMode="numeric" aria-label={label} value={typed} size={Math.max(4, typed.length)}
      onFocus={(event) => event.target.select()} onChange={(event) => setTyped(event.target.value)} onBlur={() => finish(true, false)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();   // иначе тот же Enter нажмёт кнопку, на которую вернулся фокус
        finish(event.key === 'Enter', true);
      }} />
  );
}

/** Слова пером на месте суммы. `--n` — их ширина в em: по ней CSS ужимает строку на телефоне. */
function Said({ busy, done, children }: { busy?: boolean; done?: number; children: string }) {
  // До загрузки шрифтов — оценка по числу букв: первый рендер в браузере должен совпасть с серверным.
  const ems = useFonts() ? penWidth(children, 100) / 100 : children.length * 0.38;
  return (
    <Pen size="verdict" tilt className={cx('ti-say', busy && 'ti-busy')} style={{ '--n': (ems + 0.1).toFixed(2) } as CSSProperties} ink={done === undefined}>
      {done === undefined ? children : <>
        {/* Черта — не часть слов: слова сменились, а она растёт дальше с того же места. */}
        <span data-ink="word">{penText(children)}</span>
        <svg className="ti-mark ti-progress" style={{ clipPath: `inset(-1em ${100 - done * 100}% -1em -1em)` }} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="ti-stroke" d={STROKE.holds} />
        </svg>
      </>}
    </Pen>
  );
}

/**
 * Безубыток. Целые проценты, меньше одного — с десятой; нуля и бесконечности не пишем: null, и `Verdict` не рисует пустой блок.
 * `atMost` — сумма была пределом сверху, и расти цене придётся не меньше.
 */
export function evenLine(by: number, atMost?: boolean) {
  const size = Math.abs(by);
  const shown = size < 1 ? Number(size.toFixed(1)) : atMost ? Math.floor(size) : Math.round(size);
  if (!shown || !Number.isFinite(shown)) return null;
  return (
    <span className="ti-even">
      {by > 0 ? 'To break even, the price has to ' : 'You stay in profit until the price '}
      <span className="ti-nowrap">{by > 0 ? 'rise' : 'falls'} {atMost && 'at least '}<Pen size="value">{growth(shown)}</Pen></span>
    </span>
  );
}

// Кегль суммы пером: чем больше цифр в обеих суммах, тем мельче, чтобы фраза держалась в две строки.
const penSize = (amount: number, back: number, holds: boolean, atMost?: boolean) =>
  atMost ? (amount >= 10_000 ? '.94em' : '1.18em') : amount >= 10_000 ? (holds ? '.94em' : '1.1em') : holds ? '1.18em' : back >= 1_000 ? '1.4em' : '1.8em';

type VerdictProps = {
  /** Продолжает процент: «if 6 linked wallets sell first.» */
  reason?: ReactNode;
  /** На сколько процентов цена должна вырасти, чтобы вернуть вложенное. С минусом — сколько может упасть, пока ты в плюсе. */
  breakEven?: number;
  /** Кегль для длинных имён. Со словами вместо суммы включён сам. */
  long?: boolean;
  as?: 'h1' | 'h2';
} & (
  | {
    /** Вместо «Buying TOKEN for». */
    title?: ReactNode; action?: string; token?: string;
    amount: number; back: number;
    /** `back` — предел сверху: «under $12 back» (ADR-0037). */
    atMost?: boolean;
    /** Жест, если его решает не только потеря: вердикт не solid или раньше продают другие (DESIGN.md «Принцип»). */
    state?: Ice;
    /** Есть — сумму можно править на месте. */
    onAmount?: (amountUsd: number) => void;
    /** Сумма под линейкой: см. `Struck`. */
    live?: boolean;
    say?: undefined; busy?: undefined;
  }
  /** Слова пером вместо суммы: «the pool didn’t answer». `busy` — ещё считаем, это не ответ; `done` — какая доля ответов пришла, 0–1. */
  | { title: ReactNode; say: string; busy?: boolean; done?: number; amount?: undefined }
);

/** Главная фраза экрана: печатью — что ты делаешь, пером — сколько вернётся. */
export function Verdict({ reason, breakEven = 0, long, as: As = 'h1', ...p }: VerdictProps) {
  let answer;
  if (p.say !== undefined) answer = <>{p.title}<br /><Said busy={p.busy} done={p.done}>{p.say}</Said></>;
  else {
    const { title, action = 'Buying', token, amount, back, atMost, state = iceState(amount, back, atMost), onAmount, live } = p;
    const holds = state === 'holds';
    const struck = <Struck amountUsd={amount} state={state} live={live} />;
    answer = (
      <>
        {title ?? <>{action} {token}<br />for</>}{' '}
        {onAmount ? <Sum value={amount} onChange={onAmount}>{struck}</Sum> : struck}{' '}
        <Pen size="verdict" tilt className={cx(holds && amount >= 10_000 && 'ti-wide')} style={{ fontSize: penSize(amount, back, holds, atMost) }}>
          {inPen(backText(back, atMost))}<Back />{holds && <Tick />}
        </Pen>
      </>
    );
  }
  const even = evenLine(breakEven, p.amount !== undefined && p.atMost);
  return (
    <div className="ti-verdict">
      <As className={cx('print-headline', (long ?? p.say !== undefined) && 'ti-long')}>{answer}</As>
      {(reason || even) && (
        <div className="print-lead" role={p.busy ? 'status' : undefined}>
          {reason && p.amount !== undefined && <><b>{lossText(p.back / p.amount - 1, p.atMost)}</b>{' '}</>}
          {reason}
          {even}
        </div>
      )}
    </div>
  );
}

/** Крупная сумма вне главной фразы: сравнить две-три рядом. `state` — как у `Verdict`. */
export function Amount({ label, amount, back, atMost, state = iceState(amount, back, atMost) }: { label?: ReactNode; amount: number; back: number; atMost?: boolean; state?: Ice }) {
  return (
    <div className="ti-amount">
      {label && <p className="print-text">{label}</p>}
      <p className="ti-amount-line print-amount"><Struck amountUsd={amount} state={state} />{state === 'holds' && <Tick />}</p>
      <Pen as="p" size="amount">{inPen(backText(back, atMost))}<Back /></Pen>
    </div>
  );
}

// Больше кругов в строку не влезает (связанных бывает 400), а часть группы соврала бы о доле продавших: говорят слова.
const mostDots = 12;
/** Связанные кошельки в ряд, площадь круга — доля. Первые `sold` зачёркнуты. */
function Dots({ shares, sold }: { shares: number[]; sold: number }) {
  const [largest, smallest, gap] = [14, 2, 8];
  const radii = shares.map((share) => Math.max(smallest, largest * Math.sqrt(share / Math.max(...shares))));
  const height = 2 * largest + 7;
  const left = (i: number) => radii.slice(0, i).reduce((x, r) => x + 2 * r + gap, 0);
  const width = left(radii.length) - gap;
  return (
    <svg className="ti-dots" viewBox={`-6 0 ${width + 12} ${height}`} width={width + 12} height={height} role="img" aria-label={`${sold} of ${shares.length} sold`}>
      {radii.map((r, i) => (
        <g key={i}>
          <circle className="ti-wallet-linked" cx={left(i) + r} cy={height / 2} r={r} />
          {i < sold && <path className="ti-stroke" style={{ strokeWidth: 2.5 }} d={crossAt(left(i) + r, height / 2, r + 1)} pathLength={1} data-ink="strike" />}
        </g>
      ))}
    </svg>
  );
}

type NoticeProps = {
  title: ReactNode; children?: ReactNode; actions?: ReactNode; label?: string;
  /** Доли связанных кошельков; кто продал — первыми, их `sold`. */
  wallets?: number[]; sold?: number;
} & (
  /** Сколько возвращалось и сколько вернётся теперь. */
  | { amount: number; back: number }
  | { amount?: undefined; back?: undefined }
);
/** Строка под шапкой: новость о монете или «расчёт устарел». Стоит на странице и ничего не закрывает. */
export function Notice({ title, children, actions, label = 'News', wallets = [], sold = 0, ...sum }: NoticeProps) {
  return (
    <aside className="ti-notice" aria-label={label}>
      {wallets.length > 0 && wallets.length <= mostDots && <Dots shares={wallets} sold={sold} />}
      <p className="print-row">
        <b>{title}</b>{' '}
        {sum.amount !== undefined && (
          <><span className="ti-nowrap"><Struck state="cracks" small amountUsd={sum.amount} /> <Pen size="value">{inPen(sum.back)}<Back /></Pen></span>{' '}</>
        )}
        {children}
      </p>
      {actions && <div className="ti-row">{actions}</div>}
    </aside>
  );
}
