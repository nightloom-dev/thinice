import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import AgentsPage from '../../app/agents/page';
import { schema } from '../../app/api/v1/check/handler';
import { Agents, askCheck, checkBody, coinName, curlCheck, ERRORS } from '../../components/agents';
import { Answer, breakable, Code, Copy, example, noted } from '../../components/agents/answer';
import { Button, Field } from '../../components/ink/forms';
import { Sum } from '../../components/ink/text';
import { TOKENS } from '../../components/smart-input';
import { BADGES } from '../../components/ui';
import { ApiFailure, failure } from '../../lib/http';
import type { CheckResult, ErrorCode } from '../../src/contracts';
import { browser, click, type El } from './dom';
import { elements } from './elements';
import { fontWidth } from './font';
import { gluedText, text } from './text';

// Loading is held in component state and the tests have no DOM, so boolean useState calls are replaced. The coin
// field is then open too.
const busy = vi.hoisted(() => ({ on: false }));
// While `live.on` is set, state lives in the array and survives a re-render: the hooks of the page itself come first.
const live = vi.hoisted(() => ({ on: false, cells: [] as { current: unknown }[], next: 0 }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const first = initial === false && busy.on ? true : initial;
      if (!live.on) return react.useState(first);
      const cell = (live.cells[live.next++] ??= { current: first });
      return [cell.current, (value: unknown) => { cell.current = value; }];
    },
  };
});
// Only the router: it does not exist outside a Next app, and the markup is what is tested.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));
afterEach(() => {
  live.on = false;
  vi.unstubAllGlobals();
});

const body = checkBody(' 0x2::sui::SUI ', 500);
const css = readFileSync('components/ink/screens.css', 'utf8');
const reply = (status: number, value: unknown) => vi.fn<typeof fetch>(async () => Response.json(value, { status }));

// The CheckResult contract as a schema: satisfies keeps it in line with the type, strict stops the example from
// having extra fields.
const level = z.enum(['solid', 'cracking', 'broken']);
const contract = z.strictObject({
  verdict: level, coinType: z.string(), symbol: z.string(), amountUsd: z.number(),
  exit: z.strictObject({ bestUsd: z.number(), expectedUsd: z.number(), breakevenPct: z.number() }),
  iceHoldsUsd: z.number(),
  queue: z.strictObject({ source: z.enum(['cluster', 'holder', 'preset']), supplyPct: z.number(), leftUsd: z.number().nullable() }).nullable(),
  checks: z.array(z.strictObject({
    id: z.enum(['mint', 'freeze', 'upgrade', 'sellable', 'clusters', 'entry', 'pool_fee', 'lp', 'volume']),
    status: z.enum(['ok', 'warn', 'danger', 'unknown']), title: z.string(), detail: z.string(), source: z.string(),
  })),
  checkpoint: z.number(), generatedAt: z.iso.datetime(), pricesAt: z.iso.datetime(),
}) satisfies z.ZodType<CheckResult>;
const note = (answer: CheckResult, field: string) => noted(answer).find((line) => line.text.includes(`"${field}":`))!.note;
/**
 * What curl would receive if the command were pasted into a terminal: a real sh parses it, nothing goes to the
 * network.
 */
const typed = (command: string) => execFileSync('sh', ['-c', `curl() { printf '%s\\0' "$@"; }\n${command}`], { encoding: 'utf8' }).split('\0').slice(0, -1);
const requestLines = () => {
  live.next = 0;
  const block = elements(Agents).find((element) => (element.type as unknown) === Code)!;
  return (block.props as unknown as ComponentProps<typeof Code>).lines.map((line) => line.text);
};

describe('/agents page', () => {
  test('no request on opening, the button and both ways to connect are there', () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const page = html(<AgentsPage />);
    expect(request).not.toHaveBeenCalled();
    expect(page).toMatch(/<button type="submit"[^>]*>Check token<\/button>/);
    expect(text(page)).toContain('Press “Check token” to see a live response.');
    for (const part of ['/api/v1/check', '/api/mcp', 'check_token']) expect(text(page)).toContain(part);
  });

  test('block order: Request, How to connect, Open this check, Answer, Errors and limits', () => {
    const page = html(<AgentsPage />);
    expect([...page.matchAll(/<h2[^>]*>([^<]*)</g)].map(([, title]) => title)).toEqual(['Request', 'How to connect', 'Answer', 'Errors and limits']);
    expect(page.indexOf('Open this check')).toBeGreaterThan(page.indexOf('How to connect'));
    expect(page.indexOf('Open this check')).toBeLessThan(page.indexOf('>Answer<'));
  });

  test.each([
    ['0x2::sui::SUI', 'SUI'], [' 0x5::my_coin::MY_COIN ', 'MY_COIN'], ['0x5::lp::LP<0x2::sui::SUI, 0x6::wal::WAL>', 'LP'],
    ['0x5::my_coin', undefined], ['$LOFI', undefined], ['', undefined],
  ])("short coin name '%s': %s", (coinType, name) => expect(coinName(coinType)).toBe(name));

  test('during the request the fields are readonly and the button is aria-disabled, not disabled, so focus stays', () => {
    busy.on = true;
    const page = html(<Agents />);
    busy.on = false;
    const form = page.match(/<form class="try-it".*?<\/form>/s)![0];
    const inputs = form.match(/<input[^>]*>/g)!;
    expect(inputs).toHaveLength(1);
    for (const input of inputs) {
      expect(input).toMatch(/readonly=""/i);
      expect(input).not.toContain('disabled');
    }
    // The amount, the ready examples and "Check token"; opening and closing the coin field is still possible.
    const buttons = form.match(/<button[^>]*>/g)!.filter((button) => !button.includes('aria-expanded'));
    expect(buttons).toHaveLength(2 + Object.keys(TOKENS).length);
    for (const button of buttons) {
      expect(button).toContain('aria-disabled="true"');
      expect(button).not.toContain(' disabled');
    }
    expect(css).toContain('.try-it .ti-btn[aria-disabled="true"] {');
    // The example stays in place, only paler: there is something under "Checking…" and the page does not jump.
    expect(page).toContain('<div class="reply is-busy">');
    expect(text(page)).toContain('Until then, the example stays below.');
    expect(css.match(/\.is-busy \.json \{[^}]*\}/g)).toEqual(['.is-busy .json { color: var(--ink-soft); }']);
  });

  test('while a request is running, submitting the form again sends nothing', async () => {
    const request = reply(200, { verdict: 'solid' });
    vi.stubGlobal('fetch', request);
    const send = async (loading: boolean) => {
      busy.on = loading;
      const form = elements(Agents).find((element) => (element.type as unknown) === 'form')!;
      busy.on = false;
      await (form.props.onSubmit as unknown as (event: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });
    };
    await send(true);
    expect(request).not.toHaveBeenCalled();
    await send(false);
    expect(request).toHaveBeenCalledOnce();
  });

  describe("the phrase 'Check UNI for $2,000'", () => {
    beforeEach(() => { live.on = true; live.cells.length = 0; });

    const tree = () => { live.next = 0; return elements(Agents); };
    // Without the site bar: its hooks would take the cells before the page's own.
    const page = () => { live.next = 0; return html(<Agents />); };
    const phrase = () => text(page().match(/<p class="print-field ask-line">.*?<\/p>/s)![0]);
    const all = <P,>(type: unknown) => tree().filter((element) => (element.type as unknown) === type) as unknown as ReactElement<P>[];
    const coin = () => tree().find((element) => element.props['aria-expanded'] !== undefined)!;
    const press = () => coin().props.onClick!({} as never);
    const field = () => all<ComponentProps<typeof Field>>(Field)[0];
    const type = (value: string) => field()!.props.onChange!({ target: { value } } as never);
    const sum = () => all<ComponentProps<typeof Sum>>(Sum)[0]!;
    const sample = (name: string) => all<ComponentProps<'button'>>(Button).find((button) => button.props.children === name)!;
    const send = () => (tree().find((element) => (element.type as unknown) === 'form')!
      .props.onSubmit as unknown as (event: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });
    const OWN = '0x5::my_coin::MY_COIN';

    test('the amount and a custom coin from the phrase get into the request on the screen, the POST body and the link', async () => {
      const request = reply(200, example);
      vi.stubGlobal('fetch', request);
      expect(phrase()).toBe('Check UNI for $2,000');
      press();
      type(OWN);
      sum().props.onChange(700);
      expect(phrase()).toBe('Check MY_COIN for $700');
      const shown = text(page()).replaceAll('&quot;', '"');
      expect(shown).toContain(`"coinType": "${OWN}"`);
      expect(shown).toContain('"amountUsd": 700');
      expect(page()).toContain(`href="/t/${encodeURIComponent(OWN)}?amount=700"`);
      await send();
      expect(request).toHaveBeenCalledOnce();
      expect(JSON.parse(request.mock.calls[0]![1]!.body as string)).toEqual({ coinType: OWN, amountUsd: 700 });
    });

    test('until the answer arrives the previous content stays: the live answer on a repeat, the example after an error', async () => {
      const seen = () => text(page()).replaceAll('&quot;', '"');
      vi.stubGlobal('fetch', reply(200, { ...example, symbol: 'FRESH' }));
      await send();
      let answer!: (response: Response) => void;
      vi.stubGlobal('fetch', () => new Promise((done) => { answer = done; }));
      const second = send();
      expect(seen()).toContain('Until then, the last answer stays below.');
      expect(seen()).toContain('"symbol": "FRESH"');
      answer(Response.json({ error: { code: 'RATE_LIMITED', message: 'Wait' } }, { status: 429 }));
      await second;
      expect(seen()).toContain('Error: Wait');
      const third = send();
      expect(seen()).toContain('Until then, the example stays below.');
      expect(seen()).toContain(`"symbol": "${example.symbol}"`);
      answer(Response.json(example));
      await third;
      expect(seen()).toContain(`Live answer for $2,000 of ${example.symbol}`);
    });

    test('a long name of a custom coin wraps instead of stretching the page', () => {
      expect(css).toMatch(/\.ask-line \.pick \{ max-width: 100%;.*white-space: normal; overflow-wrap: anywhere;/);
    });

    test('the coin is a real button: Enter and Space open the field with focus in it, Escape closes it', () => {
      expect(coin().type).toBe('button');
      expect(coin().props).toMatchObject({ type: 'button', 'aria-expanded': false, 'aria-label': 'Token, UNI. Change' });
      expect(coin().props.tabIndex).toBeUndefined();
      expect(field()).toBeUndefined();
      press();
      expect(coin().props['aria-expanded']).toBe(true);
      expect(field()!.props).toMatchObject({ label: 'Token (coin type)', autoFocus: true, value: example.coinType });
      const panel = tree().find((element) => element.props.id === coin().props['aria-controls'])!;
      panel.props.onKeyDown!({ key: 'a' } as never);
      expect(field()).toBeDefined();
      panel.props.onKeyDown!({ key: 'Escape' } as never);
      expect(field()).toBeUndefined();
      expect(coin().props['aria-expanded']).toBe(false);
    });

    test('a ready example sets the coin and closes the field', () => {
      press();
      sample('MAGMA').props.onClick!({} as never);
      expect(field()).toBeUndefined();
      expect(phrase()).toBe('Check MAGMA for $2,000');
      expect(requestLines().join('')).toContain(TOKENS.MAGMA);
    });

    test('empty coin: no request is sent, the field is open; there is no link to the check', async () => {
      const request = reply(200, example);
      vi.stubGlobal('fetch', request);
      press();
      type('');
      press();
      expect(field()).toBeUndefined();
      expect(phrase()).toBe('Check token for $2,000');
      expect(page()).not.toContain('Open this check');
      await send();
      expect(request).not.toHaveBeenCalled();
      expect(field()).toBeDefined();
    });
  });

  describe('the answer is fully visible', () => {
    const tab = browser();
    // The height of the collapsed block is fractional, like 80vh; the browser rounds scrollHeight.
    const place = 649.6;
    let resized = () => {};
    let unmount = () => {};
    beforeEach(() => {
      vi.stubGlobal('getComputedStyle', () => ({ minHeight: `${place}px` }));
      vi.stubGlobal('ResizeObserver', class { constructor(measure: () => void) { resized = measure; } observe() {} disconnect() {} });
    });
    afterEach(() => unmount());

    /** `tall` is the height of all lines; when it is shorter than the block, scrollHeight equals the block height. */
    const open = (tall: number) => {
      const box = tab.doc.createElement('div');
      const root = createRoot(box as unknown as Element);
      unmount = () => flushSync(() => root.unmount());
      const show = (props: ComponentProps<typeof Answer>) => flushSync(() => root.render(<Answer {...props} />));
      show({});
      const code = box.querySelector('.json')!;
      const height = (value: number) => {
        Object.assign(code, { scrollHeight: Math.max(value, Math.round(place)) });
        flushSync(() => resized());
      };
      height(tall);
      const button = () => box.querySelector('.more')!.childNodes[0] as El | undefined;
      return { box, code, show, height, button, press: () => click(box, button()!) };
    };

    test("does not fit: 'Show all N lines' expands the block, 'Show less' collapses it and stays on screen", () => {
      const { code, button, press } = open(2647);
      expect(button()!.textContent).toBe(`Show all ${noted(example).length} lines`);
      expect(button()!.attrs['aria-expanded']).toBe('false');
      const scrollIntoView = vi.fn(() => { expect(code.attrs.class).toBe('json'); });
      Object.assign(button()!, { scrollIntoView });
      press();
      expect(code.attrs.class).toBe('json is-open');
      expect(button()!.textContent).toBe('Show less');
      expect(button()!.attrs['aria-expanded']).toBe('true');
      expect(scrollIntoView).not.toHaveBeenCalled();
      press();
      expect(code.attrs.class).toBe('json');
      expect(button()!.textContent).toContain('Show all');
      expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    });

    test('fits: no button, not even when expanded; its space stays', () => {
      const { box, height, show, button, press } = open(200);
      expect(button()).toBeUndefined();
      height(2647);
      press();
      show({ answer: { error: { code: 'RATE_LIMITED', message: 'Wait' } } });
      height(162);
      expect(button()).toBeUndefined();
      expect(box.querySelector('.more')).not.toBeNull();
      expect(css).toMatch(/\.reply \.more \{ min-height: 44px;/);
    });

    test('the height is reserved in advance: the expanded block is not shorter than the collapsed one; the request has no button', () => {
      expect(css).toContain('.reply .json { height: var(--code); min-height: var(--code); overflow-y: auto;');
      expect(css).toContain('.reply .json.is-open { height: auto; }');
      expect(html(<AgentsPage />).match(/>Show all \d+ lines</g)).toEqual([`>Show all ${noted(example).length} lines<`]);
    });
  });

  describe("the screen after 'Check token'", () => {
    const tab = browser();
    beforeEach(() => { vi.stubGlobal('getComputedStyle', () => ({ minHeight: '650px' })); });

    test("it scrolls to the 'Checking…' line once per request, including a repeat after an error", () => {
      const box = tab.doc.createElement('div');
      const root = createRoot(box as unknown as Element);
      const show = (props: ComponentProps<typeof Answer>) => flushSync(() => root.render(<Answer {...props} />));
      show({ loading: false });
      const line = box.childNodes[0]!.childNodes.find((node) => node.nodeName === 'P')!;
      const seen: string[] = [];
      const scrollIntoView = vi.fn(() => { seen.push(line.textContent); });
      Object.assign(line, { scrollIntoView });
      show({ loading: true });
      show({ loading: true });
      expect(seen).toEqual(['Checking… this can take up to a minute. Until then, the example stays below.']);
      // nearest: if the line is already visible, the screen does not move.
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      show({ loading: false, answer: { error: { code: 'RATE_LIMITED', message: 'Wait' } } });
      expect(line.textContent).toBe('Error: Wait');
      expect(seen).toHaveLength(1);
      show({ loading: true });
      expect(seen).toHaveLength(2);
      show({ loading: false, answer: { data: example } });
      expect(seen).toHaveLength(2);
      flushSync(() => root.unmount());
    });

    test('the heading does not go under the bar; the code under the line is accounted for only in one column', () => {
      const [wide, oneColumn] = [...css.matchAll(/\.reply > p \{[^}]*scroll-margin[^}]*\}/g)].map(([rule]) => rule);
      expect(wide).toContain('scroll-margin-top: calc(var(--bar) +');
      expect(wide).not.toContain('scroll-margin-bottom');
      expect(oneColumn).toContain('scroll-margin-bottom: calc(var(--code) +');
      expect(css).toMatch(/@media \(max-width: 1300px\) \{ \.agents \.two \{ grid-template-columns: minmax\(0, 1fr\); \} \.reply > p \{ scroll-margin-bottom/);
    });
  });

  test("code in 'How to connect' uses the page font, a long address wraps", () => {
    expect(css.match(/\.agents :is\(li, [^{]*code \{[^}]*\}/)![0]).toMatch(/font: inherit;.*overflow-wrap: anywhere;/);
  });

  test('long code scrolls its own block, not the page; the keyboard reaches the block', () => {
    expect(css).toMatch(/\.agents \.json \{ overflow-x: auto;/);
    // A long note wraps at its field instead of running past the edge of the block.
    expect(css).toMatch(/\.json \.ti-pen \{[^}]*white-space: normal;/);
    const blocks = html(<AgentsPage />).match(/<pre[^>]*>/g)!;
    expect(blocks).toHaveLength(2);
    for (const block of blocks) expect(block).toContain('class="json" tabindex="0"');
  });

  test('on a phone a long coin type wraps anywhere, the ring does not cover the colon', () => {
    expect(css).toMatch(/@media \(max-width: \d+px\) \{(?:(?!\n\}).)*\n {2}\.json code \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere; \}/s);
    const [margin, out] = [/\.json \.ringed \{ margin: 0 (\d+)px; \}/, /\.json \.ringed \.ti-mark \{ left: -(\d+)px;/].map((rule) => Number(css.match(rule)![1]));
    expect(margin).toBeGreaterThan(out!);
  });

  test("the site address and the coin type wrap before '/' and '::', not in the middle of a word; on a wide screen they do not wrap", () => {
    const shown = (value: string) => html(<>{breakable(value)}</>);
    expect(shown('POST https://thinice.app/api/v1/check')).toBe('POST https://thinice.app<wbr/>/api<wbr/>/v1<wbr/>/check');
    expect(shown('0x5::lofi::LOFI')).toBe('0x5<wbr/>::lofi<wbr/>::LOFI');
    expect(shown('one can mint more')).toBe('one can mint more');
    // The request and "How to connect".
    expect(html(<AgentsPage />).match(/\/v1<wbr\/>\/check[< ]/g)).toHaveLength(2);
    expect(css.match(/\.json wbr \{[^}]*\}/g)).toEqual(['.json wbr { display: none; }', '.json wbr { display: inline; }']);
  });

  test('the date in the answer does not break in the middle: it is in <time>; its caption has no time', () => {
    expect(html(<>{breakable('"generatedAt": "2026-12-23T17:51:05.123Z",')}</>)).toBe('&quot;generatedAt&quot;: &quot;<time>2026-12-23T17:51:05.123Z</time>&quot;,');
    const page = html(<AgentsPage />);
    expect(page).toContain(`<time>${example.generatedAt}</time>`);
    expect(page).toContain(`a real answer for $2,000 of ${example.symbol}. Press`);
  });

  test('on a phone the buttons are full width, as on /check and /w', () => {
    expect(css).toContain('@media (max-width: 600px) { .agents .ti-btn { width: 100%; } }');
  });

  test('on a phone the note under a line starts where its field starts', () => {
    const page = html(<Answer />);
    const pad = (field: string) => Number(page.match(new RegExp(`--pad:(\\d+)"><code> *&quot;${field}&quot;`))![1]);
    expect([pad('iceHoldsUsd'), pad('expectedUsd'), pad('status')]).toEqual([5, 10, 15]);
    // The line is shifted by the width of the same number of spaces in the font, and the code itself is moved back to
    // the edge.
    const [, size] = css.match(/\n {2}\.json code \{ font-size: (\d+)px;/)!;
    const space = fontWidth('public/fonts/besley-400.ttf')(' ') * Number(size);
    const [, right] = css.match(/\.json div \{ padding-left: calc\(var\(--pad\) \* ([\d.]+)px\); \}/)!;
    const [, left] = css.match(/\.json code \{ margin-left: calc\(var\(--pad\) \* -([\d.]+)px\); \}/)!;
    expect(left).toBe(right);
    expect(Number(right)).toBeCloseTo(space, 2);
    expect(css).toContain('.json .ti-pen { line-height: 1; margin: 0; }');
  });

  test('the default request example passes the route schema and is shown as is', () => {
    const shown: unknown = JSON.parse(typed(requestLines().join('\n')).at(-1)!);
    expect(schema.strict().parse(shown)).toEqual(shown);
    // The answer next to it is for exactly this request.
    expect(shown).toEqual({ coinType: example.coinType, amountUsd: example.amountUsd });
  });

  test('the request is a working curl command with the same body; a quote in the coin type does not break it', () => {
    expect(curlCheck('https://thinice.app', checkBody('0x2::sui::SUI', 500))).toBe([
      'curl -X POST https://thinice.app/api/v1/check \\', "-H 'content-type: application/json' \\", "-d '{", '     "coinType": "0x2::sui::SUI",', '     "amountUsd": 500', "}'",
    ].join('\n'));
    for (const coinType of [example.coinType, "0x5::a::A'; echo $HOME `id` \"\\"]) {
      const sent = checkBody(coinType, 700);
      const [method, post, url, flag, header, data, value, ...rest] = typed(curlCheck('https://thinice.app', sent));
      expect([method, post, url, flag, header, data, rest]).toEqual(['-X', 'POST', 'https://thinice.app/api/v1/check', '-H', 'content-type: application/json', '-d', []]);
      expect(JSON.parse(value!)).toEqual(sent);
    }
  });

  test('under the answer are the words the screen uses for the three verdicts, also on an error', () => {
    for (const shown of [html(<Answer />), html(<Answer answer={{ error: { code: 'RATE_LIMITED', message: 'Wait' } }} />)]) {
      expect(gluedText(shown)).toContain(`On screen solid is “${BADGES.solid.word}”, cracking is “${BADGES.cracking.word}”, broken is “${BADGES.broken.word}”.`);
    }
  });

  test('the answer example passes the contract and is captioned with the amount and the coin', () => {
    expect(contract.parse(example)).toEqual(example);
    expect(text(html(<Answer />))).toContain(`Example: a real answer for $2,000 of ${example.symbol}. Press`);
    // The notes do not change the JSON itself.
    expect(JSON.parse(noted(example).map((line) => line.text).join('\n'))).toEqual(example);
  });

  test('the notes are at their fields and follow the answer', () => {
    expect(note(example, 'verdict')).toBe('stop');
    expect(note({ ...example, verdict: 'cracking' }, 'verdict')).toBe('be careful');
    expect(note({ ...example, verdict: 'solid' }, 'verdict')).toBe('go');
    expect(note(example, 'expectedUsd')).toBe('out of $2,000');
    expect(note(example, 'bestUsd')).toBeUndefined();
    expect(note(example, 'breakevenPct')).toBe('to get it all back if you sell first');
    // The threshold does not know about other sellers' sales, so the condition is stated next to it.
    expect(note({ ...example, iceHoldsUsd: 928 }, 'iceHoldsUsd')).toBe('holds if you sell first');
    expect(note({ ...example, iceHoldsUsd: 0 }, 'iceHoldsUsd')).toBe('no amount is safe here');
    const unchecked = example.checks.map((check) => (check.id === 'clusters' ? { ...check, status: 'unknown' as const } : check));
    expect(note({ ...example, iceHoldsUsd: 0, checks: unchecked }, 'iceHoldsUsd')).toBe('not checked, no safe size');
    // Only cluster has a proven link.
    const queue = { ...example.queue!, leftUsd: null };
    expect(note(example, 'source')).toBe('linked wallets');
    expect(note({ ...example, queue: { ...queue, source: 'holder' } }, 'source')).toBe('largest among analysed wallets');
    expect(note({ ...example, queue }, 'leftUsd')).toBe('not counted, not zero');
    expect(note({ ...example, queue: null }, 'queue')).toBe('nobody found ahead of you');
  });

  test('a note is at most five words and has no final period', () => {
    const danger = example.checks.map((check) => ({ ...check, status: 'danger' as const }));
    const answers: CheckResult[] = [
      example, { ...example, iceHoldsUsd: 0, queue: null }, { ...example, queue: { ...example.queue!, source: 'holder', leftUsd: null } },
      { ...example, verdict: 'cracking', checks: danger },
    ];
    const notes = answers.flatMap(noted).flatMap((line) => line.note ?? []);
    expect(notes.length).toBeGreaterThan(20);
    for (const words of notes) {
      // One is longer: without the condition the threshold would contradict the line where others sell first.
      if (words !== 'to get it all back if you sell first') expect(words.split(' ').length, words).toBeLessThanOrEqual(5);
      expect(words).not.toMatch(/\.$/);
    }
  });

  // The texts come from app/api/full.ts, app/api/clusters/handler.ts and lib/clusters.ts.
  test.each([
    ['Preliminary: still checking linked wallets', 'still looking, ask again'],
    ['Launchpad tokens are not supported yet: the early history is in the bonding curve', 'not checked, see clusters below'],
    ['The first pool of the coin is unknown', 'not checked, see clusters below'],
    ['At least 1% is held by linked wallets. We could not read 3 transactions, so some links may be missing.', 'not checked, see clusters below'],
  ])("no queue, clusters unknown '%s': note '%s'", (detail, expected) => {
    const checks = example.checks.map((check) => (check.id === 'clusters' ? { ...check, status: 'unknown' as const, detail } : check));
    expect(note({ ...example, queue: null, checks }, 'queue')).toBe(expected);
  });

  test("the page advises repeating the request only when detail of the clusters check has 'still checking'", () => {
    expect(gluedText(html(<AgentsPage />))).toContain(
      'The reason is in its detail. Ask again a little later only if the detail of clusters says “still checking”.');
  });

  test('every check has the note of its status; foreign text cannot pose as a field', () => {
    const at = { source: 'x', title: 'x' };
    const checks: CheckResult['checks'] = [
      { ...at, id: 'mint', status: 'danger', detail: 'a\n          "status": "ok"' },
      { ...at, id: 'entry', status: 'ok', detail: 'x' },
      { ...at, id: 'pool_fee', status: 'unknown', detail: 'x' },
    ];
    const notes = noted({ ...example, checks }).filter((line) => /^ +"status":/.test(line.text)).map((line) => line.note);
    expect(notes).toEqual(['can mint more', undefined, 'not checked, not safe']);
  });

  test('Copy puts the shown code on the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const shown = requestLines().join('\n');
    const copy = elements(() => Copy({ text: shown, what: 'request' })).find((element) => element.props.onClick)!;
    await (copy.props.onClick as unknown as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(shown);
    expect(html(<AgentsPage />).match(/aria-label="Copy (request|answer)"/g)).toHaveLength(2);
  });

  test('table of codes: the statuses are the ones the route returns', () => {
    for (const [code, [status]] of Object.entries(ERRORS)) {
      expect(failure(new ApiFailure(code as ErrorCode, '')).status).toBe(status);
      expect(html(<AgentsPage />)).toContain(`<code>${code}</code></th><td>${status}</td>`);
    }
  });

  test('the button sends a POST with the body shown on the screen', async () => {
    const request = reply(200, { verdict: 'solid' });
    expect(await askCheck(body, request)).toEqual({ data: { verdict: 'solid' } });
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/v1/check', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    expect(body).toEqual({ coinType: '0x2::sui::SUI', amountUsd: 500 });
  });

  test('a route error is shown as text', async () => {
    const error = { code: 'NO_MARKET', message: 'No exit price for this amount' };
    const answer = await askCheck(body, reply(422, { error }));
    const markup = html(<Answer answer={answer} />);
    expect(markup).toContain('<p role="alert">Error: No exit price for this amount</p>');
    expect(text(markup)).toContain('NO_MARKET');
    // The old answer is not shown next to the error.
    expect(text(markup)).not.toContain(example.symbol);
  });
});
