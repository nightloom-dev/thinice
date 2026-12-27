'use client';
// Everything on screen is a function of the height of the line's end; layout.ts calculates the places.
import './fall.css';
import { memo, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { heavyWidth, Pen, penWidth, Struck, useFonts } from '../ink/marks';
import { cx, usd } from '../ink/pen.ts';
import { useHand, useScroll } from '../ink/scroll';
import { reducedMotion } from '../ink/writing';
import { covered, digit, hang, layout, type Measure, type Measured, type Phrase } from './layout.ts';
import type { Step } from './model.ts';

/** The comma of the handwritten font hangs too low in a large amount. */
export const raised = (text: string) => text.split(',').flatMap((part, i) => (i ? [<span key={i} className="comma">,</span>, part] : [part]));
export const Raised = ({ children }: { children: string }) => raised(children);

const measure: Measure = (text, font) => (font === 'pen' ? penWidth(text, 100) / 100 : heavyWidth(text, 100) / 100 - 0.03 * text.length);
const levelOf = (box: Element) => (parseFloat(getComputedStyle(box).getPropertyValue('--at')) / 100) * window.innerHeight;

const passed = (dots: { y: number }[], tip: number) => dots.filter((dot) => dot.y <= tip).length;

function read(box: Element, sum: Element): Measured {
  const { left, top, width } = box.getBoundingClientRect(), dollar = box.querySelector('.tip-dollar')!, at = dollar.getBoundingClientRect(), css = getComputedStyle(dollar);
  const [lean, reach, ink] = ['--lean', '--reach', '--ink'].map((name) => parseFloat(css.getPropertyValue(name))) as [number, number, number];
  return {
    width, edge: parseFloat(getComputedStyle(box.closest('.ti-page')!).paddingLeft), hero: box.querySelector('.hero')!.getBoundingClientRect().height,
    sum: parseFloat(getComputedStyle(sum).fontSize), level: levelOf(box), window: window.innerHeight,
    narrow: window.matchMedia('(max-width: 700px)').matches,
    portrait: window.matchMedia('(max-width: 700px) and (min-height: 521px), (orientation: portrait)').matches,
    still: reducedMotion(),
    tip: { x: at.left - left, y: at.top - top, em: parseFloat(css.fontSize), lean, reach, ink },
  };
}

/** under: how much of the bottom is still covered by the amount. */
const Said = memo(function Said({ phrase: { name, plain, struck, truth, live, way, size, pen, indent, left, top }, lead, sold, under, crossed }: {
  phrase: Phrase; lead: number; sold: number; under: number; crossed: boolean;
}) {
  const words = plain || way !== 'tall' ? [struck.join(' ')] : struck;
  return (
    <div className={cx('heard', `is-${way}`, words.length > 1 && 'is-twice', crossed && 'is-crossed')} style={{ left, top, fontSize: size, clipPath: `inset(-1em -3em ${under.toFixed(1)}px)` }}>
      {name && <span className="print-lead" style={{ fontSize: lead }}>{name}</span>}
      <span className="phrase">
        {plain && <span>{plain} </span>}
        {words.map((part) => <span key={part}><Struck state={name ? 'cracks' : 'through'}>{part}</Struck></span>)}
      </span>
      <Pen style={{ fontSize: pen, marginLeft: indent }}>
        {live ? [<span key="sold" className="count" style={{ minWidth: `${String(sold).length * digit}em` }}>{sold}</span>, truth.slice(truth.indexOf(' '))] : truth}
      </Pen>
    </div>
  );
});

/** Time for the line to leave the first screen. */
const leaveMs = 600;
/** The timer of Writing starts with the script, the stroke starts before it. Counts the frame that is being drawn. */
const isWritten = (box: Element) => {
  const dollar = box.querySelector('.tip-dollar')!.parentElement!;
  return !!dollar.getAnimations && dollar.getAnimations().every(({ effect, currentTime }) => Number(effect!.getComputedTiming().endTime) - Number(currentTime) < 1000 / 60);
};

/** steps must not be empty. */
export function Fall({ putUsd, steps, children }: { putUsd: number; steps: Step[]; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), sum = useRef<HTMLParagraphElement>(null), leftAt = useRef<number>(null), hits = useRef<number>(undefined);
  const fonts = useFonts();
  const [page, setPage] = useState<ReturnType<typeof layout>>(null);
  const [scrolled, setScrolled] = useState(0);
  const [drawn, setDrawn] = useState(0);

  useLayoutEffect(() => {
    const el = box.current!;
    const place = () => setPage(layout(read(el, sum.current!), putUsd, steps, measure));
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [putUsd, steps, fonts]);

  const ask = useScroll((now) => {
    if (!page || page.put) return;
    const el = box.current!, y = levelOf(el) - el.getBoundingClientRect().top, tip = Math.max(page.hero, Math.min(y, page.end)), { length } = page.endAt(tip);
    // The line goes on from the upright of "$" without a stop, or at once after a press.
    // The beginning of the line, about two of its widths, is under the upright: it is there at once.
    if (leftAt.current === null && (!el.querySelector('.hero')!.hasAttribute('data-writing') || isWritten(el))) leftAt.current = now - (leaveMs * 2 * page.stroke) / length;
    const out = leftAt.current === null ? 0 : Math.min(1, (now - leftAt.current) / leaveMs);
    // Before flushSync, which may also apply a new layout and restart the count.
    const before = hits.current, after = hits.current = passed(page.dots, tip);
    // flushSync: in React's next task the line would lag another frame behind the scroll.
    flushSync(() => {
      setScrolled(tip);
      setDrawn(y > page.hero ? length + Math.max(0, y - page.end) * 3 : length * out);
    });
    // The first frame doesn't count: the page may open in the middle.
    if (before !== undefined && after !== before) {
      sum.current!.animate({ rotate: after > before ? ['0deg', '8deg', '-4deg', '2deg', '0deg'] : ['0deg', '-4deg', '3deg', '-1deg', '0deg'] }, { duration: 620, easing: 'ease-out' });
    }
    if (out < 1) ask();
  });

  useLayoutEffect(() => {
    hits.current = undefined;
    ask();
  }, [page, ask]);

  useHand(box, !!page && !page.put);
  const put = page?.put, still = !!put, tip = still ? page!.end : scrolled, length = still ? page!.length : drawn, end = page?.endAt(tip);
  const { sold } = steps[page && !still ? Math.max(0, passed(page.dots, tip) - 1) : 0]!;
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
                <g key={y} className={cx('seller', y <= tip && 'is-on')} style={{ translate: y <= tip ? undefined : `${(end!.x - x).toFixed(1)}px ${(tip - y).toFixed(1)}px` }}><circle cx={x} cy={y} r={r} /><text x={x} y={y} dy=".35em">{label}</text></g>
              ))}
            </svg>
            <div className={cx('fall-note', tip > page.note.top + page.note.height && 'is-crossed')}>
              {page.note.rows.map((row, i) => (
                <Pen key={row} style={{ left: page.note.left, top: page.note.top + (i * page.note.height) / page.note.rows.length, fontSize: page.note.size }}>{row}</Pen>
              ))}
            </div>
            {page.phrases.map((phrase) => (
              <Said key={phrase.truth} phrase={phrase} lead={page.lead} sold={sold} under={covered(phrase, still ? Infinity : tip)} crossed={tip >= phrase.crossedAt} />
            ))}
            {put && (
              <p className="ti-pen fall-put" style={{ left: put.left, top: put.top, fontSize: put.size }}><Raised>{usd(putUsd)}</Raised> in</p>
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
