import { statSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { Snapshot } from '../../components/demo';
import recorded from '../../components/demo/snapshot.json';
import { fall, rows } from '../../components/landing/model';
import { model } from '../../components/token-screen/model';
import { buy, returnedUsd } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT } from '../../lib/thresholds';
import type { Status } from '../../src/contracts';

// Снимок перезаписывают: ожидания считаем из него же, чисел не пишем.
const coins = recorded as unknown as Snapshot[];
const [lofi, , , safe] = coins as [Snapshot, Snapshot, Snapshot, Snapshot];
const amountUsd = 2000;
const screen = ({ token, curve, clusters }: Snapshot, amount = amountUsd) =>
  model({ token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd: amount });

/** Та же монета с другой группой: остатки — в целых монетах. Пустая — группы нет вовсе. */
function withGroup(coin: Snapshot, holds: number[], status: Status = 'ok'): Snapshot {
  const sells = holds.map((coins) => String(BigInt(coins) * 10n ** BigInt(coin.token.rights.token.decimals!)));
  const tokens = String(sells.reduce((sum, own) => sum + BigInt(own), 0n));
  const group = { ...lofi.clusters.clusters.find((c) => c.kind === 'linked')!, tokens, supplyPct: 0.1, wallets: [] };
  const clusters = { ...coin.clusters, check: { ...coin.clusters.check, status }, clusters: holds.length ? [group] : [], largestHolder: null };
  return { ...coin, sells, clusters };
}
/** Та же монета, у создателя и его кошельков столько процентов выпуска. */
function withCreator(coin: Snapshot, supplyPct: number): Snapshot {
  const creator = { ...coins[2]!.clusters.clusters.find((c) => c.kind === 'creator')!, supplyPct };
  return { ...coin, clusters: { ...coin.clusters, clusters: [creator, ...coin.clusters.clusters] } };
}
function withMint(coin: Snapshot, status: Status): Snapshot {
  const [mint, ...others] = coin.token.rights.checks;
  return { ...coin, token: { ...coin.token, rights: { ...coin.token.rights, checks: [{ ...mint, status }, ...others] } } };
}

describe('снимок', () => {
  test('четыре монеты, меньше 40 КБ, без свечей и списков кошельков', () => {
    expect(coins.map((c) => c.token.rights.token.symbol)).toEqual(['LOFI', 'FUD', 'TURBOS', 'TRUTH']);
    expect(statSync('components/demo/snapshot.json').size).toBeLessThan(40_000);
    for (const { token, clusters } of coins) {
      expect(token.liquidity.candles).toBeUndefined();
      for (const c of clusters.clusters) expect([c.links, c.members]).toEqual([[], undefined]);
    }
  });

  test('sells — вся крупнейшая связанная группа: ненулевые остатки по возрастанию', () => {
    expect(lofi.sells.length).toBeGreaterThan(6);
    for (const { sells, clusters } of coins) {
      const own = sells.map(BigInt);
      expect(own.every((tokens, i) => tokens > 0n && (i === 0 || tokens >= own[i - 1]!))).toBe(true);
      expect(String(own.reduce((sum, tokens) => sum + tokens, 0n))).toBe(clusters.clusters.find((c) => c.kind === 'linked')?.tokens ?? '0');
    }
  });
});

describe('fall', () => {
  test.each([500, 2000, 20_000])('LOFI на $%d: от своего выхода до суммы экрана токена, шесть шагов вниз', (amount) => {
    const { backUsd, steps } = fall(lofi, amount);
    const { outcomes } = screen(lofi, amount);
    expect(backUsd).toBe(outcomes.find((o) => o.id === 'you')!.usd);
    expect(steps).toHaveLength(6);
    expect(steps.at(-1)).toEqual({ sold: lofi.sells.length, usd: outcomes.find((o) => o.id === 'linked')!.usd });
    steps.forEach(({ sold, usd }, i) => {
      expect(sold).toBeGreaterThan(steps[i - 1]?.sold ?? 0);
      expect(usd).toBeLessThan(steps[i - 1]?.usd ?? backUsd!);
    });
  });

  test('шаг — первый кошелёк, после которого сумма не выше своей доли пути', () => {
    // Равные остатки: каждый кошелёк опускает сумму почти одинаково — шаги идут через равное число кошельков.
    const { backUsd, steps } = fall(withGroup(lofi, Array<number>(60).fill(100)), amountUsd);
    const end = steps.at(-1)!.usd;
    steps.forEach(({ sold, usd }, i) => {
      expect(usd).toBeLessThanOrEqual(backUsd! - ((backUsd! - end) * (i + 1)) / 6 + 1e-9);
      expect(Math.abs(sold - 10 * (i + 1))).toBeLessThanOrEqual(1);
    });
  });

  test('всё держит один кошелёк: последний обрыв не делим на выдуманные ступени', () => {
    expect(fall(withGroup(lofi, [1, 1, 1, 1, 1, 1, 1, 5_000_000]), amountUsd).steps.map((s) => s.sold)).toEqual([8]);
  });

  test('до шести кошельков — каждый кошелёк', () => {
    expect(fall(withGroup(lofi, [1, 20, 3_000_000]), amountUsd).steps.map((s) => s.sold)).toEqual([1, 2, 3]);
    expect(fall(withGroup(lofi, [1, 2, 3, 4, 5, 6_000_000]), amountUsd).steps.map((s) => s.sold)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('группы нет или она за сеткой — шагов нет, свой выход известен', () => {
    const backUsd = returnedUsd(lofi.curve, amountUsd);
    expect(fall(withGroup(lofi, []), amountUsd)).toEqual({ backUsd, steps: [] });
    expect(fall(withGroup(lofi, [1, 1_000_000_000]), amountUsd)).toEqual({ backUsd, steps: [] });
  });
});

describe('rows', () => {
  const row = (coin: Snapshot, amount = amountUsd) => rows([coin], amount)[0]!;

  test('сумма и вердикт — экрана токена; галочка только при solid', () => {
    for (const amount of [100, 2000, 20_000]) {
      rows(coins, amount).forEach((r, i) => {
        const { answer, verdict } = screen(coins[i]!, amount);
        expect(r).toMatchObject({ symbol: coins[i]!.token.rights.token.symbol, sumUsd: answer.sumUsd, solid: verdict!.level === 'solid' });
        expect(r.ice === 'holds').toBe(r.solid);
      });
    }
  });

  test('группа забирает больше, чем свой выход, — названа она, даже когда выпуск не закрыт', () => {
    const linked = `${lofi.sells.length} linked wallets`;
    expect(row(lofi)).toMatchObject({ reason: linked, ice: 'through', solid: false });
    expect(row(withMint(lofi, 'danger')).reason).toBe(linked);
  });

  test('право выпуска живо — раньше тонкого пула', () => {
    expect(row(withMint(withGroup(lofi, []), 'danger'), 20_000).reason).toBe('Can mint more');
  });

  test('теряется на своём выходе — тонкий пул, даже когда кошельки не проверены или группа мала', () => {
    expect(row(withGroup(lofi, [], 'unknown'), 20_000).reason).toBe('Thin pool');
    expect(row(withGroup(lofi, [1, 1, 1]), 20_000).reason).toBe('Thin pool');
  });

  test('кошельки не проверены — так и сказано, без галочки', () => {
    expect(row(withGroup(safe, [], 'unknown'), 100)).toMatchObject({ reason: 'Linked wallets not checked', ice: 'cracks', solid: false });
  });

  test('ничего не нашли — «No linked wallets» с галочкой; группа, которая почти не мешает, названа', () => {
    expect(row(withGroup(safe, []), 100)).toMatchObject({ reason: 'No linked wallets', ice: 'holds', solid: true });
    expect(row(withGroup(safe, [1, 1, 1]), 100)).toMatchObject({ reason: '3 linked wallets', ice: 'holds', solid: true });
  });

  test('крупная доля у создателя названа раньше кошельков: «No linked wallets» рядом с ней — неправда', () => {
    for (const holds of [[], [1, 1, 1]]) {
      expect(row(withCreator(withGroup(safe, holds), CRACKING_CLUSTER_SUPPLY_PCT), 100).reason).toBe(`Creator holds ${CRACKING_CLUSTER_SUPPLY_PCT}%`);
    }
    expect(row(withCreator(withGroup(safe, []), 39.85), 100)).toMatchObject({ reason: 'Creator holds 40%', ice: 'holds', solid: true });
    expect(row(withCreator(withGroup(safe, []), CRACKING_CLUSTER_SUPPLY_PCT - 1), 100).reason).toBe('No linked wallets');
    expect(row(withCreator(withGroup(safe, [], 'unknown'), 54), 100).reason).toBe('Linked wallets not checked');
  });

  test('группы нашли, но остатки у всех нулевые — так и сказано', () => {
    const empty = { ...withGroup(safe, [0]), sells: [] };
    expect(row(empty, 100)).toMatchObject({ reason: 'Linked wallets hold 0%', ice: 'holds', solid: true });
  });

  test('продают больше, чем видит кривая, — сумма сверху, и лёд от неё не держит', () => {
    const far = row(withGroup(lofi, [1_000_000_000]));
    expect(far).toMatchObject({ atMost: true, ice: 'through', solid: false });
    expect(far.sumUsd).toBeGreaterThan(0);
    // Дороже последнего отрезка кривой твои монеты не продать; +1 — округление «under $X» вверх.
    const [before, last] = lofi.curve.sell.slice(-2) as [{ tokens: number; usd: number }, { tokens: number; usd: number }];
    const price = (last.usd - before.usd) / (last.tokens - before.tokens);
    expect(far.sumUsd).toBeLessThanOrEqual(buy(lofi.curve, amountUsd)! * price + 1);
  });

  test('суммы нет — нет и штриха', () => {
    const { token } = lofi.token.rights;
    const blind = { ...lofi, token: { ...lofi.token, rights: { ...lofi.token.rights, token: { ...token, decimals: null } } } };
    expect(row(blind)).toMatchObject({ sumUsd: null, ice: undefined, solid: false });
  });
});
