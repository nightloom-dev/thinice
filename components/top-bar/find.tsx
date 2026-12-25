'use client';
// Поле верхней панели: ищет, а когда страницу прокрутили — называет то, что на ней открыто, и сколько вернётся.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_AMOUNT_USD } from '../../lib/thresholds';
import { cx, inPen, usd } from '../ink/pen';
import { Back } from '../ink/text';
import { EXAMPLES, LABEL, looksLike, ResolveAnswer, TOKENS, useQuestion } from '../smart-input';
import { tokenHref } from '../ui';
import { lately, type Opened, useNowOpened } from './opened';
import { useAway } from './use-away';

/** Ниже этого заголовок страницы уже ушёл под панель. */
const deepPx = 250;
/** Та же граница, что у панели в screens.css. */
const phonePx = 720;
function useWindow(event: 'scroll' | 'resize', read: () => boolean) {
  return useSyncExternalStore((notify) => {
    window.addEventListener(event, notify, { passive: true });
    return () => window.removeEventListener(event, notify);
  }, read, () => false);
}
const isDeep = () => window.scrollY > deepPx;
const isPhone = () => window.innerWidth <= phonePx;
const typing = (target: EventTarget | null) => !!(target as Element | null)?.closest?.('input:not([type=range], [type=checkbox]), textarea, select, [contenteditable]');

/** «LOFI for $5,000» — та же монета с другой суммой: спрашиваем её адрес, тикер бывает и у подделки. */
function askedOf(text: string, coin: Opened['coin']) {
  const amount = coin && text.startsWith(`${coin.symbol} `) && /^(?:for )?(\$?[\d.,]+k?)$/i.exec(text.slice(coin.symbol.length + 1))?.[1];
  return amount ? `${coin.coinType} ${amount}` : text;
}

export function Find() {
  const { text, answer, loading, type, submit } = useQuestion();
  const [open, setOpen] = useState<{ from?: Opened } | null>(null);   // from — что было в поле, когда его открыли
  const pathname = usePathname();
  const deep = useWindow('scroll', isDeep);
  const phone = useWindow('resize', isPhone);
  const opened = useNowOpened();
  const checked = lately.use();
  const box = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const says = (screen?: Opened) => (screen ? (phone ? screen.text.replace(' for ', ' ') : screen.text) : '');
  const seen = opened && (deep || (opened.always && !phone)) ? opened : undefined;
  const shown = says(open ? open.from : seen);
  const typed = text.trim();
  const fresh = typed !== shown;   // в поле уже не то, что стояло

  function start() {
    if (open) return;
    type(says(seen));
    setOpen({ from: seen });
    requestAnimationFrame(() => field.current?.select());   // после нажатия: само оно выделение снимает
  }
  function end() {
    type('');
    setOpen(null);
  }
  function leave() {
    end();
    field.current?.blur();
  }
  async function send(value: string) {
    if (!value.trim() || (value === text && !fresh)) return leave();
    // Панель переживает переход между экранами одного вида: прошлый ответ убираем, клавиатуру телефона тоже.
    if (await submit(value, askedOf(value.trim(), open?.from?.coin))) leave();
  }
  useAway(box, !!open, () => { if (!loading) leave(); });   // ждём ответ — он должен быть виден
  useEffect(() => () => {
    setOpen(null);
    field.current?.blur();   // останься фокус в поле, оно не открылось бы снова
  }, [pathname]);
  // «/» ставит в поле, а вставленное мимо полей попадает сюда. Открыт диалог — фокус поле не возьмёт.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      event.preventDefault();
      field.current?.focus();
    };
    const paste = (event: ClipboardEvent) => {
      const pasted = event.clipboardData?.getData('text').replace(/\s+/g, ' ').trim();
      if (!pasted || typing(event.target)) return;
      field.current?.focus();
      if (document.activeElement !== field.current) return;
      event.preventDefault();
      type(pasted);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('paste', paste);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('paste', paste);
    };
  });

  return (
    <form
      ref={box} className={cx('find', open && 'is-on', deep && 'is-deep')} role="search"
      onSubmit={(event: FormEvent) => { event.preventDefault(); void send(text); }}
      onKeyDown={(event) => { if (event.key === 'Escape') leave(); }}
    >
      <label className="q">
        <svg className="lens" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM15.2 15.2L21.5 21.5" /></svg>
        <span className="ti-sr">{LABEL}</span>
        {!open && seen && <span className="q-kind" aria-hidden="true">{seen.what}</span>}
        <input
          type="text" ref={field} autoComplete="off" spellCheck={false} enterKeyHint="go" value={open ? text : shown}
          placeholder={phone ? (open ? 'Token, wallet, trade, X post' : 'Search') : 'Paste a token, wallet, trade or X post'}
          onFocus={start} onChange={(event) => type(event.target.value)}
        />
        {!open && (seen?.back !== undefined
          ? <span className="q-back ti-pen" aria-hidden="true">{inPen(seen.back)}<Back /></span>
          : <kbd aria-hidden="true">/</kbd>)}
      </label>
      {open && (
        <div className="drop" onClick={(event) => { if ((event.target as Element).closest('a')) leave(); }}>
          {answer ? <ResolveAnswer answer={answer} onRetry={() => void send(text)} />
            : typed && fresh ? <button type="submit" className="hit"><span>{looksLike(typed)}</span><b>{typed}</b><em>Enter</em></button>
            : (
              <div className="drop-in">
                <div>
                  <h2>{checked?.length ? 'Checked lately' : 'Sample tokens'}</h2>
                  {checked?.length
                    ? checked.map(({ coinType, symbol, amountUsd, backUsd }) => (
                      <Link key={coinType} href={tokenHref(coinType, amountUsd)} prefetch={false}><b>{symbol} for {usd(amountUsd)}</b><span className="ti-pen">{inPen(backUsd)}<Back /></span></Link>
                    ))
                    : Object.entries(TOKENS).map(([symbol, coinType]) => <Link key={symbol} href={tokenHref(coinType, DEFAULT_AMOUNT_USD)} prefetch={false}><b>{symbol}</b></Link>)}
                </div>
                <div>
                  <h2>You can paste</h2>
                  {EXAMPLES.map(([what, sample]) => <button type="button" key={what} onClick={() => void send(sample)}><b>{what}</b><span>{sample}</span></button>)}
                </div>
              </div>
            )}
        </div>
      )}
    </form>
  );
}
