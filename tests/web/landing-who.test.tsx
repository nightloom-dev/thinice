// «Who’s building it?» на лендинге: чужой вопрос печатью, перо его обводит и отвечает. Прокрутка пишет и стирает.
import { readFileSync } from 'node:fs';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import { Who } from '../../components/landing/who';
import { browser, El } from './dom';
import { text } from './text';

const page = html(<Who />);
const tab = browser();
afterEach(() => vi.restoreAllMocks());

/** Раздел в окне 800 px: вопрос, ответ и логотип лежат на своих местах страницы. `state` — что с ними на этой прокрутке. */
function open() {
  const places = [{ top: 1000, height: 200 }, { top: 1220, height: 60 }, { top: 1300, height: 300 }];
  const events = new EventTarget();
  let scrollY = 0;
  const box = tab.doc.createElement('div'), root = createRoot(box as unknown as Element);
  Object.assign(window, { addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  flushSync(() => root.render(<Who />));
  const section = box.childNodes[0]!, [figure, did, sign] = section.childNodes;
  const parts = [figure!.childNodes[1]!, did!, sign!];
  vi.spyOn(El.prototype, 'getBoundingClientRect').mockImplementation(function (this: El) {
    const { top, height } = places[parts.indexOf(this)]!;
    return { top: top - scrollY, height };
  });
  return {
    state: (to: number) => {
      scrollY = to;
      events.dispatchEvent(new Event('scroll'));
      flushSync(() => { vi.advanceTimersByTime(16); });
      return parts.map((el) => el.attrs['data-both']);
    },
    close: () => flushSync(() => root.unmount()),
  };
}

test('порядок слов; читалке — вопрос, ответ и имя, без штрихов', () => {
  expect(text(page)).toBe('@lofitheyeti asked A bad trade detector… Who’s building it? we did thin ICE');
  expect(page.match(/<svg [^>]*>/g)!.every((svg) => svg.includes('aria-hidden="true"'))).toBe(true);
  // Логотип читается одним словом: его половины скрыты.
  const spoken = page.replace(/<span role="img"[^>]* aria-label="(\w+)".*?ICE<\/span><\/span>/, '$1');
  expect(text(spoken)).toBe('@lofitheyeti asked A bad trade detector… Who’s building it? we did THINICE');
});

test('вопрос обведён, «we did» — пером, сам вопрос — печатью', () => {
  expect(page).toMatch(/<span class="ti-struck">Who’s building it\?<svg [^>]*><path [^>]*data-ink="ring"/);
  expect([...page.matchAll(/<span class="ti-pen[^>]*data-ink="word"[^>]*>(.*?)<\/span>/g)].map(([, words]) => words)).toEqual(['we did', 'thin']);
});

test('цитата — слова из HACKATHON.md, пропуск отмечен многоточием', () => {
  const quote = text(page.match(/<blockquote[^>]*>(.*?)<\/blockquote>/s)![1]!).replaceAll('’', "'");
  const source = readFileSync('docs/spec/sources/HACKATHON.md', 'utf8').match(/6 декабря: «(.*?)»/)![1]!;
  const [start, end] = quote.split('… ');
  expect([source.startsWith(start!), source.endsWith(end!)]).toEqual([true, true]);
});

test('прокрутка вниз: кольцо, «we did», логотип по его середине; назад — стираются в обратном порядке', () => {
  const who = open();
  const steps: [number, string[]][] = [
    [432, ['off', 'off', 'off']], [433, ['on', 'off', 'off']],   // низ вопроса на 0,96 окна
    [504, ['on', 'off', 'off']], [505, ['on', 'on', 'off']],     // низ ответа на 0,97
    [682, ['on', 'on', 'off']], [683, ['on', 'on', 'on']],       // середина логотипа на 0,96
  ];
  for (const [to, state] of [...steps, ...steps.toReversed()]) expect([to, who.state(to)]).toEqual([to, state]);
  who.close();
});

test('без скрипта и при prefers-reduced-motion всё на месте', () => {
  expect(page).not.toContain('data-both');
  tab.reduced = true;
  const who = open();
  for (const to of [0, 1000, 0]) expect(who.state(to)).toEqual([undefined, undefined, undefined]);
  who.close();
});
