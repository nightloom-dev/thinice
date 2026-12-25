import { readFileSync } from 'node:fs';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { Demo, type Snapshot } from '../../components/demo';
import recorded from '../../components/demo/snapshot.json';
import { usd } from '../../components/ink/pen';
import { model } from '../../components/token-screen/model';
import CheckPage from '../../app/check/page';
import { text } from './text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));

const snapshot = (recorded as unknown as Snapshot[])[0]!;
const amountUsd = 1000;

describe('пример на старте', () => {
  test('дата в подписи — из stamp снимка, ссылка ведёт на тот же токен и сумму', () => {
    const later = { ...snapshot, curve: { ...snapshot.curve, stamp: { ...snapshot.curve.stamp, at: '2027-01-05T23:59:00Z' } } };
    const markup = html(<Demo snapshot={later} />);
    expect(text(markup)).toContain('Example, data from 5 Jan 2027');
    expect(markup).toContain(`href="/t/${encodeURIComponent(snapshot.coinType)}?amount=${amountUsd}"`);
  });

  test('записанный снимок: суммы из расчёта экрана токена, вложенное зачёркнуто, условие названо', () => {
    const { token, curve, clusters } = snapshot;
    const { outcomes, answer } = model({ token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd });
    const markup = html(<Demo />);
    expect(outcomes.filter((o) => o.id === 'you' || o.id === answer.shown)).toHaveLength(2);
    for (const { name, usd: back } of outcomes.filter((o) => o.id === 'you' || o.id === answer.shown)) {
      expect(text(markup)).toContain(`${name} ${usd(amountUsd)} ${usd(back!)} back`);
    }
    expect(markup.match(/class="ti-struck"/g)).toHaveLength(2);
    expect(text(markup)).toContain('If price returns to where it was before you bought');
  });

  test('вердикт не solid — галочки нет ни у одной суммы', () => {
    expect(html(<Demo />)).not.toContain('ti-tick');
  });

  test('внизу блока — подчёркнутые слова, и ссылка по-прежнему одна', () => {
    const markup = html(<Demo />);
    expect(markup).toMatch(/<span class="ti-text print-base">Open this check<\/span><\/a>$/);
    expect(markup.match(/<(a|button)\b/g)).toHaveLength(1);
    expect(readFileSync('components/ink/system.css', 'utf8')).toMatch(/\.ti-text \{[^}]*text-decoration: underline/);
  });

  // Next в production сам запрашивает маршрут видимой ссылки; в тестах и next dev этого не видно.
  test('ссылка примера не запрашивает маршрут заранее', () => {
    expect(Demo({})?.props.prefetch).toBe(false);
  });

  test('снимка нет — блока нет', () => {
    expect(html(<Demo snapshot={null} />)).toBe('');
  });

  test('на /check одно поле ввода', () => {
    const markup = html(<CheckPage />);
    expect(markup.match(/<(textarea|input)/g)).toHaveLength(1);
    expect(markup).toContain('class="demo"');
  });
});
