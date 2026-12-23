import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { Demo, type Snapshot } from '../../components/demo';
import recorded from '../../components/demo/snapshot.json';
import HomePage from '../../app/page';
import { text } from './text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));

const snapshot = recorded as unknown as Snapshot;

describe('пример на старте', () => {
  test('дата в подписи — из stamp снимка, ссылка ведёт на тот же токен и сумму', () => {
    const later = { ...snapshot, curve: { ...snapshot.curve, stamp: { ...snapshot.curve.stamp, at: '2027-01-05T23:59:00Z' } } };
    const markup = html(<Demo snapshot={later} />);
    expect(text(markup)).toContain('Example, data from 5 Jan 2027');
    expect(markup).toContain(`href="/t/${encodeURIComponent(snapshot.coinType)}?amount=${snapshot.amountUsd}"`);
  });

  test('записанный снимок даёт посчитанную сумму и график', () => {
    const markup = html(<Demo />);
    expect(text(markup)).toMatch(/\$[\d,]+ comes back −/);
    expect(markup).toContain('class="plot"');
  });

  // Next в production сам запрашивает маршрут видимой ссылки; в тестах и next dev этого не видно.
  test('ссылка примера не запрашивает маршрут заранее', () => {
    expect(Demo({})?.props.prefetch).toBe(false);
  });

  test('снимка нет — блока нет', () => {
    expect(html(<Demo snapshot={null} />)).toBe('');
  });

  test('на / по-прежнему одно поле ввода', () => {
    const markup = html(<HomePage />);
    expect(markup.match(/<(textarea|input)/g)).toHaveLength(1);
    expect(markup).toContain('canvas demo');
  });
});
