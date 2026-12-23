import type { ComponentProps } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { Habits, loadWallet, Wallet, WalletHome, WalletScreen } from '../../components/wallet';
import type { WalletReport } from '../../src/contracts';
import { elements } from './elements';
import { text } from './text';

// Роутера вне Next нет, а подключённый кошелёк даёт расширение браузера: подставляем только их.
const wallet = vi.hoisted((): { account?: string; waiting: boolean } => ({ waiting: false }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('../../components/swap', () => ({ useAccount: () => wallet, Connect: () => <button>Connect wallet</button> }));

const ADDRESS = `0x${'a1'.repeat(32)}`;
const REPORT: WalletReport = {
  address: ADDRESS,
  paperUsd: 5_300,
  handUsd: 3_378,
  positions: [
    { coinType: '0x1::lofi::LOFI', symbol: 'LOFI', amount: '4000000', paperUsd: 4_000, handUsd: 3_100, note: 'This wallet is the market' },
    { coinType: '0x5::ok::OK', symbol: 'OK', amount: '9', paperUsd: 200, handUsd: 198, note: null },
    { coinType: '0x6::thin::THIN', symbol: 'THIN', amount: '9', paperUsd: 100, handUsd: 80, note: null },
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
const view = (report: WalletReport, rest: Partial<ComponentProps<typeof Wallet>> = {}) =>
  html(<Wallet address={report.address} own={false} report={report} {...rest} />);
/** Строки таблицы монет: ячейки без разметки. */
const rows = (out: string) => [...out.matchAll(/<tr>(.*?)<\/tr>/g)].slice(1)
  .map(([, row]) => [...row!.matchAll(/<(th|td)[^>]*>(.*?)<\/\1>/g)].map((cell) => text(cell[2]!)));
const habits = (report: WalletReport, days: number, kind: 'fomo' | 'tilt' | null = null) =>
  html(<Habits report={report} days={days} kind={kind} onDays={() => {}} onKind={() => {}} />);
const EMPTY: WalletReport = {
  ...REPORT, paperUsd: 0, handUsd: 0, positions: [], unpriced: [], diagnoses: [], mistakesUsd: 0, thinIceNotMeasured: 0,
};

describe('кошелёк', () => {
  test('свой кошелёк: сколько на экране и сколько вернётся, с источником и оговоркой', () => {
    const out = view({ ...REPORT, unpriced: [] }, { own: true });
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(text(out)).toContain('Your wallet shows $5,300 $3,378 back −36% if you sell everything now. The rest only exists on the screen.');
    expect(text(out)).toContain('LP positions, staking and lending are not counted.');
    expect(text(out)).toContain('Sui GraphQL · 2026-12-22 14:32 UTC');
    expect(text(out)).toContain('Your wallet is the market');
    expect(text(out)).toMatch(/In hand now How it trades Watching Wallet 0xa1a1…a1a1/);
  });

  test('чужой кошелёк своим не назван, и Watching у него нет', () => {
    for (const tab of ['hand', 'trades', 'watching']) {
      const out = view(REPORT, { tab });
      expect(text(out)).not.toMatch(/\byou(r)?\b|Watching/i);
    }
    expect(text(view(REPORT))).toContain('This wallet shows $5,300 $3,378 back −36% if it sells everything now.');
    expect(text(view(REPORT))).toContain('This wallet is the market');
    expect(text(view(REPORT, { tab: 'trades' }))).toContain('What it bought and sold');
    expect(text(view(REPORT, { tab: 'trades', own: true }))).toContain('What you bought and sold');
  });

  test('таблица: сумма «In hand» равна handUsd, адрес монеты виден, у каждой потери есть причина', () => {
    const out = view(REPORT);
    expect(rows(out)).toEqual([
      ['LOFI 0x1::lofi::LOFI', '$4,000', '$3,100', 'This wallet is the market'],
      ['OK 0x5::ok::OK', '$200', '$198', ''],
      ['THIN 0x6::thin::THIN', '$100', '$80', 'Sells for 20% less than on paper'],
      ['DEAD 0x2::dead::DEAD', '$1,000', '$0', 'no exit market'],
      ['WHO 0x3::who::WHO', 'Not checked', 'Not checked', 'No price or no exit quote right now'],
    ]);
    const sum = (cell: number) => rows(out).reduce((all, row) => all + (Number(row[cell]!.replace(/[$,]/g, '')) || 0), 0);
    expect(sum(1)).toBe(REPORT.paperUsd);
    expect(sum(2)).toBe(REPORT.handUsd);
    expect(out).toContain('href="/t/0x1%3A%3Alofi%3A%3ALOFI?amount=1000"');
  });

  test('непроверенная монета: сказано словами, и галочки у общей суммы нет', () => {
    const kept = { ...REPORT, paperUsd: 200, handUsd: 198, positions: [REPORT.positions[1]!] };
    const heading = (report: WalletReport) => view(report).match(/<h1.*?<\/h1>/)![0];
    expect(heading({ ...kept, unpriced: [] })).toContain('ti-tick');
    expect(text(view({ ...kept, unpriced: [] }))).not.toMatch(/not checked|only exists on the screen/i);
    expect(heading(kept)).not.toContain('ti-tick');
    expect(text(view(kept))).toContain('1 coin was not checked: no price or no exit quote right now. Not in these sums.');
    const two = [...REPORT.unpriced, { coinType: '0x7::x::X', symbol: 'X', amount: '1' }];
    expect(text(view({ ...kept, unpriced: two }))).toContain('2 coins were not checked');
  });

  test('на руки больше, чем на бумаге, — держит, причины потери нет', () => {
    const out = view({ ...REPORT, paperUsd: 4_000, handUsd: 4_200, positions: [{ ...REPORT.positions[1]!, paperUsd: 4_000, handUsd: 4_200 }], unpriced: [] });
    expect(text(out)).toContain('$4,000 $4,200 back +5% if it sells everything now.');
    expect(text(out)).not.toMatch(/less than on paper|only exists/);
  });

  test('вкладки: адрес у каждой, незнакомая — это первая', () => {
    const at = (out: string) => [...out.matchAll(/<a ([^>]*)>(In hand now|How it trades|Watching)</g)]
      .map(([, attrs, label]) => `${label}${attrs!.includes('aria-current="page"') ? '*' : ''} ${attrs!.match(/href="([^"]*)"/)![1]}`);
    expect(at(view(REPORT))).toEqual([`In hand now* /w/${ADDRESS}`, `How it trades /w/${ADDRESS}?tab=trades`]);
    expect(at(view(REPORT, { own: true, home: true, tab: 'trades' }))).toEqual(['In hand now /w', 'How it trades* /w?tab=trades', 'Watching /w?tab=watching']);
    for (const tab of ['nope', 'watching', ['trades', 'hand']]) expect(at(view(REPORT, { tab }))[0]).toContain('In hand now*');
    expect(text(view(REPORT, { own: true, tab: 'watching' }))).toContain('This browser is not watching any coins.');
    expect(view(REPORT)).not.toContain('aria-label="Mistakes"');
    expect(view(REPORT, { tab: 'trades' })).toContain('aria-label="Mistakes"');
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
    expect(view(REPORT, { tab: 'trades' })).toMatch(/aria-pressed="true">7 days/);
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
    const out = text(view({ ...EMPTY, pricesMissing: 3 }, { tab: 'trades' }));
    expect(out).toContain('3 trades were only partly checked');
    expect(out).toContain('Mistakes in 7 days: not fully checked');
    expect(out).not.toMatch(/no mistakes|mistakes cost/i);
  });

  test('пустой кошелёк — слова вместо $0 и NaN', () => {
    const out = text(view(EMPTY));
    expect(out).toContain('This wallet nothing to sell No positions worth more than $1 found.');
    expect(out).toContain('LP positions, staking and lending are not counted.');
    expect(out).not.toMatch(/\$0|NaN|not checked|On paper/i);
    const trades = text(view(EMPTY, { tab: 'trades' }));
    expect(trades).toContain('No mistakes found');
    expect(trades).not.toContain('not measured');
  });

  test('есть только монеты без цены — «not checked», а не «нечего продавать»', () => {
    const out = view({ ...EMPTY, unpriced: REPORT.unpriced });
    expect(text(out)).toContain('This wallet not checked 1 coin was not checked: no price or no exit quote right now.');
    expect(rows(out)).toEqual([['WHO 0x3::who::WHO', 'Not checked', 'Not checked', 'No price or no exit quote right now']]);
    expect(text(out)).not.toMatch(/\$0|NaN|nothing to sell/);
  });

  test('загрузка: место под ответ занято, ни сумм, ни «Not checked» ещё нет', () => {
    const out = html(<Wallet address={ADDRESS} own={false} />);
    expect(text(out)).toContain('This wallet reading the coins');
    expect(rows(out)).toHaveLength(5);
    expect(out).toContain('role="status"');
    expect(text(out)).not.toMatch(/\$|not checked/i);
    expect(text(html(<Wallet address={ADDRESS} own tab="trades" />))).toContain('Your wallet reading the trades');
  });

  test('источник не ответил — без сумм и с повтором; не адрес — без повтора, с полем', () => {
    const down = html(<Wallet address={ADDRESS} own={false} error={{ code: 'UPSTREAM_UNAVAILABLE', message: 'Sui timed out' }} />);
    expect(text(down)).toContain('This wallet not checked Sui timed out So we can’t say how much of it comes back.');
    expect(text(down)).toContain('Try again');
    expect(text(down)).not.toContain('$');
    const wrong = html(<Wallet address="0xa1" own={false} error={{ code: 'INVALID_INPUT', message: 'Not an address' }} />);
    expect(text(wrong)).toContain('This address nothing to check Not an address');
    expect(text(wrong)).not.toContain('Try again');
    expect(wrong).toContain('name="address"');
  });

  test('«Try again» перечитывает кошелёк', () => {
    const onRetry = vi.fn();
    const error = { code: 'UPSTREAM_UNAVAILABLE' as const, message: 'Sui timed out' };
    elements(() => Wallet({ address: ADDRESS, own: false, error, onRetry })).find(({ props }) => props.children === 'Try again')!.props.onClick!({} as never);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  test('/w: без кошелька — кнопка и поле, пока подключение возвращается — загрузка, с кошельком — сразу он', () => {
    Object.assign(wallet, { account: undefined, waiting: false });
    const none = html(<WalletHome />);
    expect(text(none)).toContain('In hand now needs your wallet');
    expect(text(none)).toContain('Connect wallet Or paste a wallet address Check');
    expect(text(html(<WalletHome tab="watching" />))).toContain('Watching needs your wallet');
    const pattern = new RegExp(`^(?:${none.match(/pattern="([^"]*)"/)![1]})$`);
    expect([ADDRESS, ` ${ADDRESS} `, '0xa1', 'LOFI', `${ADDRESS}::a::A`].map((value) => pattern.test(value))).toEqual([true, true, false, false, false]);

    Object.assign(wallet, { waiting: true });
    expect(text(html(<WalletHome />))).toContain('Your wallet reading the coins');
    expect(text(html(<WalletHome />))).not.toContain('needs your wallet');

    Object.assign(wallet, { account: ADDRESS, waiting: false });
    const mine = html(<WalletHome />);
    expect(text(mine)).toContain('Wallet 0xa1a1…a1a1 Your wallet reading the coins');
    expect(mine).toContain('href="/w?tab=trades"');
  });

  test('/w/<адрес>: свой, только если подключён именно он', () => {
    const says = (account: string | undefined) => {
      Object.assign(wallet, { account, waiting: false });
      return text(html(<WalletScreen address={ADDRESS} />));
    };
    expect(says(undefined)).toContain('This wallet reading');
    expect(says(`0x${'b2'.repeat(32)}`)).toContain('This wallet reading');
    expect(says(ADDRESS.toUpperCase().replace('0X', '0x'))).toContain('Your wallet reading');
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
