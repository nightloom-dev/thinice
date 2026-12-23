import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import AgentsPage from '../../app/agents/page';
import { schema } from '../../app/api/v1/check/handler';
import { askCheck, checkBody, Exchange } from '../../components/agents';
import { text } from './text';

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
const reply = (status: number, value: unknown) => vi.fn<typeof fetch>(async () => Response.json(value, { status }));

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

  test('на время запроса поля readonly, а не disabled: фокус после Enter остаётся', () => {
    busy.on = true;
    const page = html(<AgentsPage />);
    busy.on = false;
    const form = page.match(/<form class="form".*?<\/form>/s)![0];
    const inputs = form.match(/<input[^>]*>/g)!;
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input).toMatch(/readonly=""/i);
      expect(input).not.toContain('disabled');
    }
    expect(form).toMatch(/<button[^>]*disabled=""/);
  });

  test('code в «How to connect» — шрифт макета', () => {
    expect(readFileSync('app/globals.css', 'utf8').match(/\.how code \{[^}]*\}/)![0])
      .toContain('font: 500 0.92em ui-monospace,');
  });

  test('пример запроса по умолчанию проходит схему маршрута и показан как есть', () => {
    const page = html(<AgentsPage />);
    const shown = page.match(/<pre>.*?<\/i>(.*?)<\/pre>/s)![1]!.replaceAll('&quot;', '"');
    const example: unknown = JSON.parse(shown);
    expect(schema.strict().parse(example)).toEqual(example);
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
    const markup = html(<Exchange origin="" body={body} answer={answer} />);
    expect(markup).toContain('<p role="alert">Error: No exit price for this amount</p>');
    expect(text(markup)).toContain('NO_MARKET');
  });
});
