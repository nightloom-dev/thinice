import { bcs } from '@mysten/sui/bcs';
import { toBase64 } from '@mysten/sui/utils';
import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { createSuiReader } from '../../lib/sui.ts';
import { compareQueue, LOFI_QUEUE } from '../../tools/queue.ts';

// Запись живого прогона proveQueue (tests/simulate/queue.test.ts) с тем же входом, что у check.
interface Exchange {
  response: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const recorded = (): Exchange[] => JSON.parse(readFileSync('tests/fixtures/sui/queue-lofi.json', 'utf8'));
const SIMULATE = 4;

function run(exchanges: Exchange[]) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(exchanges.shift()!.response)));
  return compareQueue(createSuiReader({ url: 'https://graphql.mainnet.sui.io/graphql', pauseMs: 1 }), LOFI_QUEUE);
}

/** Подменяет в записанной симуляции остаток (leftSui) — команду, вернувшую 170734389362 MIST. */
function withLeft(mist: bigint) {
  const exchanges = recorded();
  const { outputs } = exchanges[SIMULATE]!.response.data.simulateTransaction;
  const u64 = (value: bigint) => toBase64(bcs.u64().serialize(value).toBytes());
  const left = outputs.find((o: any) => o.returnValues?.[0]?.value.bcs === u64(170_734_389_362n)); // eslint-disable-line @typescript-eslint/no-explicit-any
  left.returnValues[0].value.bcs = u64(mist);
  return exchanges;
}

afterEach(() => vi.unstubAllGlobals());

test('записанный ответ: расхождение напечатано, проверка зелёная', async () => {
  const { ok, report } = await run(recorded());
  expect(ok).toBe(true);
  expect(report).toContain('расхождение 0.010% при пороге 0.5%  ok');
});

// curveSui записи — 170718061355: 0.5% от него — 853590307 MIST.
test.each([
  ['выше', 171_571_651_662n],
  ['ниже', 169_864_471_048n],
])('симуляция %s кривой на 0.5% — красно', async (_, mist) => {
  const { ok, report } = await run(withLeft(mist));
  expect(ok).toBe(false);
  expect(report).toContain('РАСХОЖДЕНИЕ');
});

test('нулевой остаток — не выполнено, а не зелёное', async () => {
  const { ok, report } = await run(withLeft(0n));
  expect(ok).toBe(false);
  expect(report).toContain('не выполнено: leftSui = 0');
});

test('симуляция не прошла — не выполнено с причиной', async () => {
  const exchanges = recorded();
  exchanges[SIMULATE]!.response.data.simulateTransaction = {
    effects: { status: 'FAILURE', executionError: { message: 'Insufficient coin balance' } },
    outputs: null,
  };
  const { ok, report } = await run(exchanges);
  expect(ok).toBe(false);
  expect(report).toMatch(/не выполнено: .*Insufficient coin balance/);
});
