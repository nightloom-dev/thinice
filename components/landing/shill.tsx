'use client';
// «Shill us» (docs/design/DESIGN.md «Лендинг `/`»): читатель собирает чужой пост из готовых слов, мы отвечаем на каждое пером.
import './shill.css';
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Triangle } from '../ink/forms';
import { NOT_CHECKED } from '../ink/lists';
import { Pen, penWidth, Struck, Tick, useFonts } from '../ink/marks';
import { Both, useAnew } from '../ink/scroll';
import { reducedMotion } from '../ink/writing';
import { useAway } from '../top-bar/use-away';
import { coins } from './model';
import { answers, type Claim, type Say, words } from './shill-model';

/** Сколько список ещё стоит после выбора: кольцо успевает обойти слово (`--ink-for` в shill.css). */
const ringMs = 260;

/** Enter и пробел на слове браузер сам превращает в нажатие. */
function Option({ chosen, word, onPick }: { chosen: boolean; word: string; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useAnew(ref, chosen);
  return (
    <button type="button" role="option" ref={ref} tabIndex={-1} aria-selected={chosen} onClick={onPick}>
      {chosen ? <Struck state="around">{word}</Struck> : word}
    </button>
  );
}

/** Слово, которое меняют на месте. `Pick` здесь не подходит: у него список телефона, а не печать и кольцо. `children` — как слово выглядит. */
function Choose({ label, value, options, onChange, children }: {
  label: string; value: string; options: string[]; onChange: (word: string) => void; children: ReactNode;
}) {
  const box = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState<'choosing' | 'chosen'>();   // chosen — слово уже новое, фокус вернулся, в списке дорисовывается кольцо
  const id = useId();
  const choosing = open === 'choosing';
  const each = () => [...list.current!.childNodes] as HTMLElement[];
  useAway(box, !!open, () => setOpen(undefined));

  useLayoutEffect(() => {
    if (!choosing) return;
    each().find((el) => el.getAttribute('aria-selected') === 'true')!.focus({ preventScroll: true });
    list.current!.scrollIntoView({ block: 'nearest' });   // у нижнего края окна виден весь список, а не одно слово
  }, [choosing]);
  useEffect(() => {
    if (open !== 'chosen') return;
    const timer = setTimeout(() => setOpen(undefined), ringMs);
    return () => clearTimeout(timer);
  }, [open]);

  const back = (next?: 'chosen') => {
    setOpen(next);
    button.current!.focus({ preventScroll: true });
  };
  const pick = (word: string) => {
    back(word === value || reducedMotion() ? undefined : 'chosen');
    onChange(word);
  };
  const press = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Tab') return back();   // Tab браузер отсчитает уже от кнопки
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    if (!choosing) return setOpen('choosing');
    const all = each();
    all[all.indexOf(document.activeElement as HTMLElement) + step]?.focus();
  };
  return (
    <span className="choose" ref={box} onKeyDown={press}>
      <button type="button" className="chosen" ref={button} aria-haspopup="listbox" aria-expanded={choosing} aria-controls={open && id}
        aria-label={`${label}: ${value}`} onClick={() => setOpen(open ? undefined : 'choosing')}>{children}<Triangle /></button>
      {open && (
        <span className="choices" role="listbox" id={id} aria-label={label} ref={list} data-both="on">
          {options.map((word) => <Option key={word} word={word} chosen={word === value} onPick={() => pick(word)} />)}
        </span>
      )}
    </span>
  );
}

const claims: [Claim, string][] = [['early', 'When'], ['team', 'Who'], ['size', 'How much'], ['moon', 'How high']];
const tickers = coins.map(({ token }) => `$${token.rights.token.symbol}`);

export function Shill() {
  useFonts();
  const [ticker, setTicker] = useState(tickers[0]!);
  const [say, setSay] = useState<Say>({ early: 'Hidden gem', team: 'Based team', size: 'Aped $3k', moon: '10x soon' });
  const said = answers(coins[tickers.indexOf(ticker)]!, say);
  return (
    <section className="shill">
      <h2 className="big">Shill us</h2>
      <div className="shill-line">
        <p className="phrase"><Choose label="Coin" value={ticker} options={tickers} onChange={setTicker}>{ticker}</Choose></p>
        <p className="print-lead">Change any word.</p>
      </div>
      {claims.map(([claim, label]) => {
        const word = say[claim], { pen, ice, solid } = said[claim];
        return (
          <Both key={claim} className="shill-line" says={`${word} ${ice} ${pen}`}>
            <p className="phrase">
              <Choose label={label} value={word} options={words[claim]} onChange={(next) => setSay({ ...say, [claim]: next })}>
                {ice ? <Struck state={ice}>{word}</Struck> : word}
              </Choose>
              {solid && <Tick />}
            </p>
            <div className="shill-answer">
              {pen ? <Pen as="p" style={{ '--n': (penWidth(pen, 100) / 100 + 0.12).toFixed(2) } as CSSProperties}>{pen}</Pen> : <p className="print-lead">{NOT_CHECKED}</p>}
            </div>
          </Both>
        );
      })}
    </section>
  );
}
