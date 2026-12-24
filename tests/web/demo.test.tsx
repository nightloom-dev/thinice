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

describe('example at the start', () => {
  test('the caption date is the stamp of the snapshot, the link leads to the same token and amount', () => {
    const later = { ...snapshot, curve: { ...snapshot.curve, stamp: { ...snapshot.curve.stamp, at: '2027-01-05T23:59:00Z' } } };
    const markup = html(<Demo snapshot={later} />);
    expect(text(markup)).toContain('Example, data from 5 Jan 2027');
    expect(markup).toContain(`href="/t/${encodeURIComponent(snapshot.coinType)}?amount=${amountUsd}"`);
  });

  test('recorded snapshot: the amounts come from the token screen calculation, the paid amount is crossed out, the condition is named', () => {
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

  test('the verdict is not solid: no amount has a tick', () => {
    expect(html(<Demo />)).not.toContain('ti-tick');
  });

  test('the block ends with underlined words, and there is still a single link', () => {
    const markup = html(<Demo />);
    expect(markup).toMatch(/<span class="ti-text print-base">Open this check<\/span><\/a>$/);
    expect(markup.match(/<(a|button)\b/g)).toHaveLength(1);
    expect(readFileSync('components/ink/system.css', 'utf8')).toMatch(/\.ti-text \{[^}]*text-decoration: underline/);
  });

  // In production Next itself requests the route of a visible link; this is not seen in tests or next dev.
  test('the example link does not prefetch the route', () => {
    expect(Demo({})?.props.prefetch).toBe(false);
  });

  test('no snapshot, no block', () => {
    expect(html(<Demo snapshot={null} />)).toBe('');
  });

  test('/check has a single input field', () => {
    const markup = html(<CheckPage />);
    expect(markup.match(/<(textarea|input)/g)).toHaveLength(1);
    expect(markup).toContain('class="demo"');
  });
});
