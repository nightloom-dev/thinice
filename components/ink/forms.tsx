'use client';
// Всё, что нажимают и заполняют. Только печать: пером кнопки и поля не пишут (ADR-0031). Цели от 44 px — в system.css.
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { Pen } from './marks.tsx';
import { cx } from './pen.ts';

type ButtonProps = {
  /** `primary` — одна на экран, `text` — подчёркнутое мелкое действие. */
  variant?: 'primary' | 'default' | 'text';
  size?: 'lg' | 'sm';
} & (ComponentProps<typeof Link> | ({ href?: undefined } & ComponentProps<'button'>));
/** Кнопка; с `href` — ссылка того же вида. */
export function Button({ variant = 'default', size = 'lg', className, ...rest }: ButtonProps) {
  const look = variant === 'text' ? cx('ti-text print-base', className)
    : cx('ti-btn', size === 'sm' ? 'ti-btn-sm print-base' : 'print-row', variant === 'primary' && 'ti-btn-primary', className);
  return rest.href === undefined ? <button type="button" {...rest} className={look} /> : <Link {...rest} className={look} />;
}

/** Поле с подписью. `hideLabel` прячет её с экрана, скринридер подпись читает. */
export function Field({ label, hideLabel, size = 'lg', className, ...rest }: Omit<ComponentProps<'input'>, 'size'> & {
  label: string; hideLabel?: boolean; size?: 'lg' | 'sm';
}) {
  return (
    <label className="ti-field print-base">
      <span className={hideLabel ? 'ti-sr' : undefined}>{label}</span>
      <input type="text" {...rest} className={cx('ti-input', size === 'sm' ? 'ti-input-sm print-base' : 'print-field', className)} />
    </label>
  );
}

/** Треугольник вниз у печатного слова, которое можно сменить. */
export const Triangle = () => <svg viewBox="0 0 20 11" aria-hidden="true"><path d="M0 0H20L10 11z" /></svg>;

/** Печатное слово, которое можно сменить: поверх него лежит прозрачный системный список. */
export function Pick({ options, value, onChange, label }: {
  options: { id: string; label: string }[]; value: string; onChange: (id: string) => void; label: string;
}) {
  return (
    <span className="ti-pick">
      {/* Слово скринридер прочитает у списка: второй раз не нужно. */}
      <span aria-hidden="true">{options.find((option) => option.id === value)?.label}</span>
      <Triangle />
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </span>
  );
}

interface TabsProps {
  /** С `href` — ссылка на страницу, без него — переключатель на месте. `news` — сколько нового, пером. */
  items: { id: string; label: string; href?: string; news?: number }[];
  value: string;
  onChange?: (id: string) => void;
  label: string;
  /** Черта во всю ширину: вкладки страницы. `children` встают справа на ней же. */
  line?: boolean;
  children?: ReactNode;
}
export function Tabs({ items, value, onChange, label, line, children }: TabsProps) {
  const tabs = items.map(({ id, label: name, href, news }) => {
    const inner = <>{name}{news ? <> <Pen as="em" size="small"><span>{`${news} `}</span>new</Pen></> : null}</>;
    return href === undefined
      ? <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange?.(id)}>{inner}</button>
      : <Link key={id} href={href} aria-current={id === value ? 'page' : undefined}>{inner}</Link>;
  });
  const row = items.some((item) => item.href !== undefined)
    ? <nav className="ti-tabs" aria-label={label}>{tabs}</nav>
    : <div className="ti-tabs" role="group" aria-label={label}>{tabs}</div>;
  return line ? <div className="ti-tabs-line print-row"><div className="ti-tabs-in">{row}{children}</div></div> : row;
}

/** Уголок строки, которая раскрывается. */
export const Down = ({ open }: { open?: boolean }) => (
  <svg className="ti-down" viewBox="0 0 22 12" width="22" height="12" aria-hidden="true" style={open ? { transform: 'scaleY(-1)' } : undefined}>
    <path d="M1 1l10 10L21 1" />
  </svg>
);
