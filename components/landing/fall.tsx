'use client';
// Падение на лендинге (DESIGN.md «Лендинг `/`»): последний штрих «$» первого экрана идёт вниз и становится ценой, рисует его
// прокрутка. Места и размеры считает layout.ts, здесь — замеры страницы и кадр. Всё, что видно, — функция высоты конца линии.
import './fall.css';
import { memo, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { heavyWidth, Pen, penWidth, Struck, useFonts } from '../ink/marks';
import { cx, usd } from '../ink/pen.ts';
import { reducedMotion, Writing } from '../ink/writing';
import { hang, layout, type Measure, type Measured, type Phrase } from './layout.ts';
import type { Step } from './model.ts';

/** Запятая рукописного шрифта висит слишком низко: внутри крупной суммы она приподнята. */
export const Raised = ({ children }: { children: string }) => children.split(',').flatMap((part, i) => (i ? [<span key={i} className="comma">,</span>, part] : [part]));

/** Печать — с межбуквенным интервалом из `.phrase`. */
const measure: Measure = (text, font) => (font === 'pen' ? penWidth(text, 100) / 100 : heavyWidth(text, 100) / 100 - 0.03 * text.length);
/** Высота окна, на которой стоит конец линии: `--at` — в процентах. */
const levelOf = (box: Element) => (parseFloat(getComputedStyle(box).getPropertyValue('--at')) / 100) * window.innerHeight;

/** Размеры страницы. Первый экран внутри блока — `.hero`, место, откуда выходит линия, — `.tip-dollar` (landing.css). */
function read(box: Element, sum: Element): Measured {
  const { left, top, width } = box.getBoundingClientRect(), dollar = box.querySelector('.tip-dollar')!, at = dollar.getBoundingClientRect(), css = getComputedStyle(dollar);
  const [lean, reach, ink] = ['--lean', '--reach', '--ink'].map((name) => parseFloat(css.getPropertyValue(name))) as [number, number, number];
  return {
    width, edge: parseFloat(getComputedStyle(box.closest('.ti-page')!).paddingLeft), hero: box.querySelector('.hero')!.getBoundingClientRect().height,
    sum: parseFloat(getComputedStyle(sum).fontSize), level: levelOf(box),
    narrow: window.matchMedia('(max-width: 700px)').matches,
    portrait: window.matchMedia('(max-width: 700px) and (min-height: 521px), (orientation: portrait)').matches,
    tip: { x: at.left - left, y: at.top - top, em: parseFloat(css.fontSize), lean, reach, ink },
  };
}

/** Чужая фраза и наша правка. Правка ждёт своего слива; прокрутили назад — снова не видна, а второй раз стоит сразу. */
const Said = memo(function Said({ phrase: { name, plain, struck, truth, way, size, pen, indent, left, top }, lead, shown, crossed }: {
  phrase: Phrase; lead: number; shown: boolean; crossed: boolean;
}) {
  const words = plain || way !== 'tall' ? [struck.join(' ')] : struck;
  return (
    <div className="heard" style={{ left, top, fontSize: size, visibility: shown ? undefined : 'hidden' }}>
      <Writing className={cx(`is-${way}`, crossed && 'is-crossed')} answer={crossed ? `landing ${struck.join(' ')}` : null}>
        {name && <span className="print-lead" style={{ fontSize: lead }}>{name}</span>}
        <span className="phrase">
          {plain && <span>{plain} </span>}
          {words.map((part) => <span key={part}><Struck state={name ? 'cracks' : 'through'}>{part}</Struck></span>)}
        </span>
        <Pen style={{ fontSize: pen, marginLeft: indent }}>{truth}</Pen>
      </Writing>
    </div>
  );
});

/** `children` — первый экран: линия начинается в нём. `steps` — не пустые. */
export function Fall({ putUsd, steps, children }: { putUsd: number; steps: Step[]; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), sum = useRef<HTMLParagraphElement>(null), leftAt = useRef<number>(null);
  const fonts = useFonts();
  const [page, setPage] = useState<NonNullable<ReturnType<typeof layout>> & { still: boolean }>();
  const [scrolled, setScrolled] = useState(0);   // высота конца линии
  const [drawn, setDrawn] = useState(0);         // сколько линии нарисовано

  useLayoutEffect(() => {
    const el = box.current!;
    const place = () => {
      const fall = layout(read(el, sum.current!), putUsd, steps, measure);
      setPage(fall ? { ...fall, still: reducedMotion() } : undefined);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [putUsd, steps, fonts]);

  useLayoutEffect(() => {
    if (!page || page.still) return;
    const el = box.current!, hero = el.querySelector('.hero')!;
    let frame = 0, hits: number | undefined;
    const draw = (now: number) => {
      frame = 0;
      const y = levelOf(el) - el.getBoundingClientRect().top, tip = Math.max(page.hero, Math.min(y, page.end)), { length } = page.endAt(tip);
      // С первого экрана линия выходит сама, как только он дописан: 1,5 с (cssMs в index.tsx) или нажатие.
      if (!hero.hasAttribute('data-writing')) leftAt.current ??= now;
      const out = leftAt.current === null ? 0 : Math.min(1, (now - leftAt.current) / 600);
      // Сразу, а не следующей задачей React: иначе линия отстаёт от прокрутки ещё на кадр.
      flushSync(() => {
        setScrolled(tip);
        // Падение кончилось — линия уходит вправо за край, втрое быстрее прокрутки.
        setDrawn(y > page.hero ? length + Math.max(0, y - page.end) * 3 : length * out);
      });
      // Слив бьёт по сумме, и она качается. Первый кадр не в счёт: страницу могли открыть посередине.
      const before = hits;
      hits = page.dots.filter((dot) => dot.y <= tip).length;
      if (before !== undefined && hits > before) sum.current!.animate({ rotate: ['0deg', '8deg', '-4deg', '2deg', '0deg'] }, { duration: 620, easing: 'ease-out' });
      if (out < 1) ask();
    };
    const ask = () => { frame ||= requestAnimationFrame(draw); };
    ask();
    window.addEventListener('scroll', ask, { passive: true });
    window.addEventListener('resize', ask);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', ask);
      window.removeEventListener('resize', ask);
    };
  }, [page]);

  const still = page?.still, tip = still ? page!.end : scrolled, length = still ? page!.length : drawn, end = page?.endAt(tip);
  return (
    <div ref={box} className={cx('drop', still && 'is-still')} style={{ paddingBottom: page?.below }}>
      {children}
      <p className="ti-sr">
        You put in {usd(putUsd)}. If {steps.at(-1)!.sold} linked wallets sell, smallest first, this much comes back: {steps.map((s) => usd(s.usd)).join(', ')}.
      </p>
      <div className="fall" aria-hidden="true">
        {page && (
          <>
            <svg className="fall-line">
              {length > 0 && <path d={page.d} style={{ strokeWidth: page.stroke, strokeDasharray: `${length} ${page.length}` }} />}
              {page.dots.map(({ x, y, r, label }) => (
                <g key={y} className={cx('seller', y <= tip && 'is-on')}><circle cx={x} cy={y} r={r} /><text x={x} y={y} dy=".35em">{label}</text></g>
              ))}
            </svg>
            <Writing className={cx('fall-note', tip > page.note.top + page.note.height && 'is-crossed')} answer={tip > page.note.top + page.note.height ? 'landing note' : null}>
              {page.note.rows.map((row, i) => (
                <Pen key={row} style={{ left: page.note.left, top: page.note.top + (i * page.note.height) / page.note.rows.length, fontSize: page.note.size }}>{row}</Pen>
              ))}
            </Writing>
            {page.phrases.map((phrase) => (
              <Said key={phrase.truth} phrase={phrase} lead={page.lead} shown={tip >= phrase.shownAt} crossed={tip >= phrase.crossedAt} />
            ))}
            {still && (
              <p className="ti-pen fall-put" style={{ left: page.endAt(page.top + 90).x + page.stroke / 2 + 16, top: page.top + 16 }}><Raised>{usd(putUsd)}</Raised> in</p>
            )}
          </>
        )}
        <p ref={sum} className="ti-pen fall-sum" style={end ? { translate: `${end.from.toFixed(1)}px`, top: still ? page!.end + hang : undefined } : { visibility: 'hidden' }}>
          <Raised>{usd(end?.sumUsd ?? putUsd)}</Raised>
          <small>{!end || end.sumUsd >= putUsd ? 'in' : 'back'}</small>
        </p>
      </div>
    </div>
  );
}
