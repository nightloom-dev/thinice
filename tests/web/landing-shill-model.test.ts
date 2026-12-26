// Ответы «Shill us». Снимок перезаписывают: ожидания считаем из него, чисел монет не пишем.
import { describe, expect, test } from 'vitest';
import type { Snapshot } from '../../components/demo';
import { backText, penText, sharePct } from '../../components/ink/pen.ts';
import { times } from '../../components/landing/layout.ts';
import { coins, rows } from '../../components/landing/model.ts';
import { answers, type Say, words } from '../../components/landing/shill-model.ts';
import { largestLinked, toTokens } from '../../components/token-screen/model';
import { queueUsd } from '../../lib/curve.ts';
import type { Cluster, Status } from '../../src/contracts';

const [lofi, fud, turbos, truth] = coins as [Snapshot, Snapshot, Snapshot, Snapshot];
const sums = [500, 3_000, 20_000];
const said: Say = { early: 'Hidden gem', team: 'No rug', size: 'Aped $3k', moon: '10x soon' };
const ask = (coin: Snapshot, say: Partial<Say> = {}) => answers(coin, { ...said, ...say });

/** Та же монета с другими группами и статусом проверки кошельков. */
const withGroups = (coin: Snapshot, status: Status, clusters: Cluster[], sells: string[] = []): Snapshot =>
  ({ ...coin, sells, clusters: { ...coin.clusters, clusters, check: { ...coin.clusters.check, status } } });
const linked = largestLinked(lofi.clusters)!;
const creator = turbos.clusters.clusters.find((c) => c.kind === 'creator')!;

test('слова: из каждого «Aped …» читается сумма, монет четыре', () => {
  expect(words.size.map((word) => Number(word.replace('Aped $', '').replace('k', '000')))).toEqual(sums);
  expect(coins).toHaveLength(4);
});

describe('size', () => {
  test('сумма, штрих и галочка — те же, что в rows()', () => {
    for (const coin of coins) {
      words.size.forEach((size, i) => {
        const { sumUsd, atMost, ice, solid } = rows([coin], sums[i]!)[0]!;
        expect(ask(coin, { size }).size).toEqual({ pen: `${backText(sumUsd!, atMost)} back`, ice, solid });
      });
    }
  });

  test('суммы нет — ответа нет, ни штриха, ни галочки', () => {
    const { rights } = lofi.token;
    const blind = { ...lofi, token: { ...lofi.token, rights: { ...rights, token: { ...rights.token, decimals: null } } } };
    expect(ask(blind).size).toEqual({});
  });
});

describe('moon', () => {
  test('LOFI: остаток к вложенному, когда раньше вышла вся связанная группа, — queueUsd', () => {
    words.size.forEach((size, i) => {
      const left = queueUsd(lofi.curve, sums[i]!, toTokens(linked.tokens, lofi.token.rights.token.decimals!))!;
      expect(ask(lofi, { size }).moon).toEqual({ pen: `${times(left / sums[i]!)} if they sell first`, ice: 'through' });
    });
  });

  test('слова про рост всегда зачёркнуты и без галочки, даже когда монета держит', () => {
    expect(ask(truth).size.solid).toBe(true);
    for (const coin of coins) {
      for (const moon of words.moon) {
        const { ice, solid } = ask(coin, { moon }).moon;
        expect(ice).toMatch(/^(cracks|through)$/);
        expect(solid).toBeUndefined();
      }
    }
  });

  test('предел сверху назван пределом и вниз не округлён', () => {
    expect([times(0.0142, true), times(0.0142), times(0.002, true)]).toEqual(['under 0.015x', '0.014x', 'under 0.01x']);
    expect(ask(turbos).moon.pen).toMatch(/^under [\d.]+x after they sell$/);
  });

  test('продавцов не нашли — ответа нет', () => {
    const alone = withGroups(lofi, 'ok', []);
    expect(ask({ ...alone, clusters: { ...alone.clusters, largestHolder: null } }).moon).toEqual({});
  });
});

describe('early', () => {
  test('группа есть — сколько кошельков и какая доля; черта — от порога вердикта', () => {
    expect(ask(lofi).early).toEqual({ pen: `${lofi.sells.length} linked wallets hold ${sharePct(linked.supplyPct)}`, ice: 'cracks' });
    expect(ask(withGroups(lofi, 'warn', [{ ...linked, supplyPct: 4.99 }], ['1'])).early).toEqual({ pen: '1 linked wallet holds 4.99%', ice: undefined });
  });

  test('проверка неполная, но связанные найдены — «at least …» без доли; черта — от того же порога', () => {
    expect(fud.clusters.check.status).toBe('unknown');
    expect(ask(fud).early).toEqual({ pen: `at least ${fud.sells.length} linked wallets`, ice: undefined });
    expect(ask(withGroups(lofi, 'unknown', [{ ...linked, supplyPct: 4.99 }], ['1'])).early).toEqual({ pen: 'at least 1 linked wallet', ice: undefined });
    expect(ask(withGroups(lofi, 'unknown', [linked], lofi.sells)).early).toEqual({ pen: `at least ${lofi.sells.length} linked wallets`, ice: 'cracks' });
  });

  test('«no linked wallets» — только после полной проверки и без единой группы', () => {
    expect(ask(withGroups(lofi, 'ok', [])).early).toEqual({ pen: 'no linked wallets' });
    expect(ask(withGroups(lofi, 'ok', [{ ...linked, tokens: '0', supplyPct: 0 }])).early).toEqual({ pen: 'linked wallets hold 0%' });
    expect(ask(withGroups(lofi, 'unknown', [])).early).toEqual({});
  });
});

describe('team', () => {
  test('право создателя важнее его доли, доля — от 5%', () => {
    expect(ask(turbos).team).toEqual({ pen: 'can mint more', ice: 'cracks' });
    expect(ask(withGroups(turbos, 'ok', [{ ...creator, supplyPct: 40 }])).team.pen).toBe('can mint more');
    expect(ask(withGroups(lofi, 'ok', [{ ...creator, supplyPct: 40.2 }])).team).toEqual({ pen: 'creator holds 40%', ice: 'cracks' });
    expect(ask(withGroups(lofi, 'ok', [{ ...creator, supplyPct: 4.99 }])).team).toEqual({ pen: 'can’t be checked' });
  });

  test('имя команды не проверяем ни у одной монеты; чистая проверка — не «честная команда»', () => {
    for (const coin of coins) expect(ask(coin, { team: 'Doxxed dev' }).team).toEqual({ pen: 'can’t be checked' });
    for (const team of ['Based team', 'No rug']) expect(ask(truth, { team }).team).toEqual({ pen: 'can’t be checked' });
  });
});

test('перо: до пяти слов, со строчной, без точки и запретных слов', () => {
  for (const coin of coins) {
    for (const size of words.size) {
      for (const { pen } of Object.values(ask(coin, { size }))) {
        if (pen === undefined) continue;
        expect(pen.split(' ').length).toBeLessThanOrEqual(5);
        expect(pen).toBe(penText(pen));
        expect(pen).not.toMatch(/^[A-Z]|\.$/);
        expect(pen).not.toMatch(/scam|insider|sniper|risk|one owner|already up/i);
      }
    }
  }
});
