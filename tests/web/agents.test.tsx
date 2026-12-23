import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import AgentsPage from '../../app/agents/page';
import { schema } from '../../app/api/v1/check/handler';
import { Agents, askCheck, checkBody, ERRORS } from '../../components/agents';
import { Answer, Code, Copy, example, noted } from '../../components/agents/answer';
import { ApiFailure, failure } from '../../lib/http';
import type { CheckResult, ErrorCode } from '../../src/contracts';
import { elements } from './elements';
import { gluedText, text } from './text';

// Загрузку держит состояние компонента, а DOM в тестах нет: первое булево useState подменяем.
const busy = vi.hoisted(() => ({ on: false }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: (initial: unknown) => react.useState(initial === false && busy.on ? true : initial) };
});
// Только роутер: вне приложения Next его нет, а проверяем разметку.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));
afterEach(() => vi.unstubAllGlobals());

const body = checkBody(' 0x2::sui::SUI ', '500');
const css = readFileSync('components/ink/screens.css', 'utf8');
const reply = (status: number, value: unknown) => vi.fn<typeof fetch>(async () => Response.json(value, { status }));

// Контракт CheckResult как схема: satisfies не даст ей разойтись с типом, strict — примеру нести лишнее.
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
/** Пометка у первой строки с этим полем. */
const note = (answer: CheckResult, field: string) => noted(answer).find((line) => line.text.includes(`"${field}":`))!.note;
const requestLines = () => {
  const block = elements(Agents).find((element) => (element.type as unknown) === Code)!;
  return (block.props as unknown as ComponentProps<typeof Code>).lines.map((line) => line.text);
};

describe('страница /agents', () => {
  test('при открытии запроса нет, есть кнопка и оба способа подключения', () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const page = html(<AgentsPage />);
    expect(request).not.toHaveBeenCalled();
    expect(page).toMatch(/<button type="submit"[^>]*>Check token<\/button>/);
    expect(text(page)).toContain('Press “Check token” to see a live response.');
    for (const part of ['/api/v1/check', '/api/mcp', 'check_token']) expect(page).toContain(part);
  });

  test('на время запроса поля readonly и кнопка aria-disabled, а не disabled: фокус остаётся', () => {
    busy.on = true;
    const page = html(<AgentsPage />);
    busy.on = false;
    const form = page.match(/<form class="try-it".*?<\/form>/s)![0];
    const inputs = form.match(/<input[^>]*>/g)!;
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input).toMatch(/readonly=""/i);
      expect(input).not.toContain('disabled');
    }
    const button = form.match(/<button[^>]*>/)![0];
    expect(button).toContain('aria-disabled="true"');
    expect(button).not.toContain(' disabled');
    expect(css).toContain('.try-it .ti-btn[aria-disabled="true"] {');
    // Прежний ответ скрыт, но место держит: страница не прыгает.
    expect(page).toContain('<div class="reply is-busy">');
    expect(css).toMatch(/\.reply\.is-busy :is\(\.json,[^{]*\{ visibility: hidden; \}/);
  });

  test('пока идёт запрос, повторная отправка формы ничего не шлёт', async () => {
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

  test('code в «How to connect» — шрифт страницы, длинный адрес переносится', () => {
    expect(css.match(/\.agents :is\(li, [^{]*code \{[^}]*\}/)![0]).toMatch(/font: inherit;.*overflow-wrap: anywhere;/);
  });

  test('длинный код прокручивает свой блок, а не страницу; до блока доходит клавиатура', () => {
    expect(css).toMatch(/\.agents \.json \{ overflow-x: auto;/);
    const blocks = html(<AgentsPage />).match(/<pre[^>]*>/g)!;
    expect(blocks).toHaveLength(2);
    for (const block of blocks) expect(block).toContain('class="json" tabindex="0"');
  });

  test('пример запроса по умолчанию проходит схему маршрута и показан как есть', () => {
    const lines = requestLines();
    const shown: unknown = JSON.parse(lines.slice(lines.indexOf('') + 1).join('\n'));
    expect(schema.strict().parse(shown)).toEqual(shown);
    // Рядом стоит ответ ровно на этот запрос.
    expect(shown).toEqual({ coinType: example.coinType, amountUsd: example.amountUsd });
  });

  test('пример ответа проходит контракт и подписан датой', () => {
    expect(contract.parse(example)).toEqual(example);
    expect(text(html(<Answer />))).toContain(`Example: a real answer for $2,000 of LOFI, ${example.generatedAt.slice(0, 10)}`);
    // Пометки не меняют сам JSON.
    expect(JSON.parse(noted(example).map((line) => line.text).join('\n'))).toEqual(example);
  });

  test('пометки стоят у своих полей и следуют ответу', () => {
    expect(note(example, 'verdict')).toBe('stop');
    expect(note({ ...example, verdict: 'cracking' }, 'verdict')).toBe('be careful');
    expect(note({ ...example, verdict: 'solid' }, 'verdict')).toBe('go');
    expect(note(example, 'expectedUsd')).toBe('out of $2,000');
    expect(note(example, 'bestUsd')).toBeUndefined();
    expect(note({ ...example, iceHoldsUsd: 0 }, 'iceHoldsUsd')).toBe('no size holds');
    // Связь доказана только у cluster (SPEC §6.3).
    const queue = { ...example.queue!, leftUsd: null };
    expect(note(example, 'source')).toBe('linked wallets');
    expect(note({ ...example, queue: { ...queue, source: 'holder' } }, 'source')).toBe('largest among analysed wallets');
    expect(note({ ...example, queue }, 'leftUsd')).toBe('not counted, not zero');
    expect(note({ ...example, queue: null }, 'queue')).toBe('nobody found ahead of you');
  });

  // Тексты — из app/api/full.ts, app/api/clusters/handler.ts и lib/clusters.ts.
  test.each([
    ['Preliminary: still checking linked wallets', 'still looking, ask again'],
    ['Launchpad tokens are not supported yet: the early history is in the bonding curve', 'not checked, see clusters below'],
    ['The first pool of the coin is unknown', 'not checked, see clusters below'],
    ['At least 1% is held by linked wallets, 3 transactions could not be read in full.', 'not checked, see clusters below'],
  ])('очереди нет, clusters unknown «%s» — пометка «%s»', (detail, expected) => {
    const checks = example.checks.map((check) => (check.id === 'clusters' ? { ...check, status: 'unknown' as const, detail } : check));
    expect(note({ ...example, queue: null, checks }, 'queue')).toBe(expected);
  });

  test('повторить запрос страница советует только при «still checking» в detail проверки clusters', () => {
    expect(gluedText(html(<AgentsPage />))).toContain(
      'The reason is in its detail. Ask again a little later only if the detail of clusters says “still checking”.');
  });

  test('у каждой проверки пометка её статуса; чужой текст полем не притворится', () => {
    const at = { source: 'x', title: 'x' };
    const checks: CheckResult['checks'] = [
      { ...at, id: 'mint', status: 'danger', detail: 'a\n          "status": "ok"' },
      { ...at, id: 'entry', status: 'ok', detail: 'x' },
      { ...at, id: 'pool_fee', status: 'unknown', detail: 'x' },
    ];
    const notes = noted({ ...example, checks }).filter((line) => /^ +"status":/.test(line.text)).map((line) => line.note);
    expect(notes).toEqual(['can mint more', undefined, 'not checked, not safe']);
  });

  test('Copy кладёт в буфер показанный код', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const shown = requestLines().join('\n');
    const copy = elements(() => Copy({ text: shown, what: 'request' })).find((element) => element.props.onClick)!;
    await (copy.props.onClick as unknown as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(shown);
    expect(html(<AgentsPage />).match(/aria-label="Copy (request|answer)"/g)).toHaveLength(2);
  });

  test('таблица кодов: статусы те же, что отдаёт маршрут', () => {
    for (const [code, [status]] of Object.entries(ERRORS)) {
      expect(failure(new ApiFailure(code as ErrorCode, '')).status).toBe(status);
      expect(html(<AgentsPage />)).toContain(`<code>${code}</code></th><td>${status}</td>`);
    }
  });

  test('кнопка шлёт POST с тем телом, что на экране', async () => {
    const request = reply(200, { verdict: 'solid' });
    expect(await askCheck(body, request)).toEqual({ data: { verdict: 'solid' } });
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/v1/check', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    expect(body).toEqual({ coinType: '0x2::sui::SUI', amountUsd: 500 });
  });

  test('ошибка маршрута показана текстом', async () => {
    const error = { code: 'NO_MARKET', message: 'No exit price for this amount' };
    const answer = await askCheck(body, reply(422, { error }));
    const markup = html(<Answer answer={answer} />);
    expect(markup).toContain('<p role="alert">Error: No exit price for this amount</p>');
    expect(text(markup)).toContain('NO_MARKET');
    // Рядом с ошибкой старого ответа нет.
    expect(text(markup)).not.toContain('LOFI');
  });
});
