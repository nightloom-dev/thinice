import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Habits, loadWallet, Wallet } from '../../components/wallet';
import type { WalletReport } from '../../src/contracts';
import { text } from './text';

const REPORT: WalletReport = {
  address: '0xa1',
  paperUsd: 5_000,
  handUsd: 3_100,
  positions: [
    { coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4000000', paperUsd: 4_000, handUsd: 3_100, note: 'This wallet is the market' },
    { coinType: '0x2::dead::DEAD', symbol: 'DEAD', amount: '1', paperUsd: 1_000, handUsd: 0, note: 'no exit market' },
  ],
  unpriced: [{ coinType: '0x3::who::WHO', symbol: 'WHO', amount: '7' }],
  diagnoses: [
    { kind: 'fomo', digest: '9xYz', at: '2026-12-01T10:00:00Z', symbol: 'LOFI', costUsd: 420, estimate: false },
    { kind: 'overpaid_pool', digest: 'AbC', at: '2026-12-02T10:00:00Z', symbol: 'DEAD', costUsd: 12, estimate: true },
  ],
  mistakesUsd: 432,
  thinIceNotMeasured: 3,
  pricesMissing: 0,
  stamp: { source: 'Sui GraphQL', at: '2026-12-22T14:32:05Z' },
};
const view = (report: WalletReport) => html(<Wallet address={report.address} report={report} />);
const habits = (report: WalletReport, days: number, kind: 'fomo' | 'tilt' | null = null) =>
  html(<Habits report={report} days={days} kind={kind} onDays={() => {}} onKind={() => {}} />);
const EMPTY: WalletReport = {
  ...REPORT, paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0,
};

describe('кошелёк', () => {
  test('три суммы с источником и оговоркой под итогом', () => {
    const out = view(REPORT);
    expect(out).toMatch(/role="group" aria-label="Your wallet shows"><span>Your wallet shows<\/span><b>\$5,000</);
    expect(out).toMatch(/aria-label="You’d get right now"><span>You’d get right now<\/span><b>\$3,100</);
    expect(out).toMatch(/aria-label="Out of reach"><span>Out of reach<\/span><b>\$1,900</);
    expect(text(out)).toContain('LP positions, staking and lending are not counted');
    expect(text(out)).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
  });

  test('монеты: полосы, ссылка на токен, метки словом и значком, монеты без цены отдельно', () => {
    const out = view(REPORT);
    expect(out).toContain('href="/t/0x1%3A%3Alofi%3A%3ALOFI?amount=1000"');
    expect(out).toContain('<i class="full" style="width:100%"><i style="width:77.5%">');
    expect(out).toContain('<i class="full" style="width:25%"><i style="width:0%">');
    expect(out).toMatch(/class="risk"><svg class="ic broken".*?<\/svg>no exit market</);
    expect(out).toMatch(/class="risk"><svg class="ic crack".*?<\/svg>This wallet is the market</);
    expect(text(out)).toContain('$3,100 of $4,000');
    // Адрес — отдельный элемент сетки последним в строке (CSS растягивает его на всю ширину), а не в колонке символа.
    expect(out).toContain('This wallet is the market</span><code>0x1::lofi::LOFI</code></a>');
    expect(text(out)).toContain('No price or no exit quote right now. Not included in the totals. WHO 0x3::who::WHO');
  });

  test('на руки больше, чем на бумаге, — полоса не шире рамки', () => {
    const positions = [{ ...REPORT.positions[0]!, handUsd: 4_200 }];
    expect(view({ ...REPORT, positions })).toContain('<i class="full" style="width:100%"><i style="width:100%">');
  });

  test('период по дате сделки: сумма, карточки видов и ссылки на разбор', () => {
    const month = habits(REPORT, 30);
    expect(text(month)).toContain('Mistakes cost $432 in 30 days');
    expect(text(month)).toContain('FOMO $420 1 trade');
    expect(text(month)).toContain('Overpaid pool $12 1 trade');
    expect(text(month)).toContain('Overpaid pool · DEAD estimate $12 2026-12-01 FOMO · LOFI $420');
    expect(month).toContain('href="/w/tx/9xYz"');
    expect(text(month)).toContain('not measured for 3 trades outside Cetus pools in the last 90 days');
    const week = text(habits(REPORT, 7));
    expect(week).toContain('Mistakes cost $0 in 7 days');
    expect(week).toContain('No mistakes found in the analysed trades of the last 7 days');
    expect(week).not.toContain('FOMO');
    expect(view(REPORT)).toMatch(/aria-pressed="true">7 days/);
  });

  test('фильтр по виду: в списке только он, сумма периода не меняется', () => {
    const out = habits(REPORT, 30, 'fomo');
    expect(out).toMatch(/aria-pressed="true"><b>FOMO/);
    expect(out).toContain('href="/w/tx/9xYz"');
    expect(out).not.toContain('href="/w/tx/AbC"');
    expect(text(out)).toContain('Mistakes cost $432');
    expect(habits(REPORT, 30, 'tilt')).toContain('href="/w/tx/AbC"');
  });

  test('сделка с двумя диагнозами считается один раз, по дорогому', () => {
    const diagnoses = REPORT.diagnoses.map((diagnosis) => ({ ...diagnosis, digest: 'same' }));
    expect(text(habits({ ...REPORT, diagnoses }, 30))).toContain('Mistakes cost $420 in 30 days');
  });

  test('тильт без цены среди ошибок — рядом с суммой сказано, что она не посчитана', () => {
    const tilted = { kind: 'tilt' as const, digest: 'T', at: '2026-12-22T10:00:00Z', symbol: 'LOFI', costUsd: null, estimate: false };
    const out = text(habits({ ...REPORT, diagnoses: [tilted] }, 7));
    expect(out).toMatch(/Mistakes cost \$0 in 7 days 7 days 30 days The cost of tilt is not counted/);
    expect(out).toContain('Tilt · LOFI not counted');
    expect(text(habits(REPORT, 30))).not.toContain('cost of tilt');
  });

  test('pricesMissing: число сделок и нижняя граница; при 0 строки нет', () => {
    const out = text(habits({ ...REPORT, pricesMissing: 3 }, 30));
    expect(out).toContain('In the last 90 days, 3 trades were only partly checked');
    expect(out).toContain('The real total may be higher.');
    expect(text(habits(REPORT, 30))).not.toContain('only partly checked');
  });

  test('ошибок 0, но цены не найдены — не говорит no mistakes и не называет $0', () => {
    const out = text(view({ ...EMPTY, pricesMissing: 3 }));
    expect(out).toContain('3 trades were only partly checked');
    expect(out).toContain('Mistakes in 7 days: not fully checked');
    expect(out).not.toMatch(/no mistakes|mistakes cost/i);
  });

  test('пустой кошелёк', () => {
    const out = text(view(EMPTY));
    expect(out).toContain('Your wallet shows $0');
    expect(out).toContain('No positions worth more than $1 found.');
    expect(out).toContain('No mistakes found');
    expect(out).not.toContain('Coins not counted');
    expect(out).not.toContain('not measured');
  });

  test('загрузка, unknown с причиной и ошибка источника — с адресом', () => {
    expect(text(html(<Wallet address="0xa1" />))).toContain('0xa1 Totals Loading wallet…');
    expect(text(html(<Wallet address="0xa1" error={{ code: 'INVALID_INPUT', message: 'Not an address' }} />))).toContain('Unknown Not an address');
    expect(text(html(<Wallet address="0xa1" error={{ code: 'UPSTREAM_UNAVAILABLE', message: 'Sui timed out' }} />))).toContain('Source error Sui timed out');
  });

  test('символ с разметкой — текст', () => {
    const unpriced = [{ coinType: '0x4', symbol: '<img src=x>', amount: '1' }];
    expect(view({ ...EMPTY, unpriced })).not.toContain('<img');
  });
  test('цена меньше доллара — «under $1», не $0', () => {
    const out = text(habits({ ...REPORT, diagnoses: [{ ...REPORT.diagnoses[0]!, costUsd: 0.375 }] }, 30));
    expect(out).toContain('Mistakes cost under $1 in 30 days');
    expect(out).toContain('FOMO under $1 1 trade');
    expect(out).toContain('FOMO · LOFI under $1');
  });
});

test('loadWallet: адрес в запросе, отчёт, ошибка API и обрыв сети', async () => {
  let url = '';
  const answer = (status: number, body: unknown): typeof fetch => async (input) => {
    url = String(input);
    return Response.json(body, { status });
  };
  expect(await loadWallet('0xa1&x', answer(200, REPORT))).toEqual({ report: REPORT });
  expect(url).toBe('/api/wallet?address=0xa1%26x');
  const error = { code: 'RATE_LIMITED', message: 'Slow down' };
  expect(await loadWallet('0xa1', answer(429, { error }))).toEqual({ error });
  const down: typeof fetch = async () => { throw new Error('offline'); };
  expect((await loadWallet('0xa1', down)).error?.code).toBe('UPSTREAM_UNAVAILABLE');
});
