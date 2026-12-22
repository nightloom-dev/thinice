import { bcs } from '@mysten/sui/bcs';
import { toBase64 } from '@mysten/sui/utils';
import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { createSuiReader } from '../../lib/sui.ts';
import { compareQueue, LOFI_QUEUE } from '../../tools/queue.ts';

// A recorded live proveQueue run (tests/simulate/queue.test.ts) with the same input as in check.
interface Exchange {
  response: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const recorded = (): Exchange[] => JSON.parse(readFileSync('tests/fixtures/sui/queue-lofi.json', 'utf8'));
const SIMULATE = 4;

function run(exchanges: Exchange[]) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(exchanges.shift()!.response)));
  return compareQueue(createSuiReader({ url: 'https://graphql.mainnet.sui.io/graphql', pauseMs: 1 }), LOFI_QUEUE);
}

/** Replaces the remainder (leftSui) in the recorded simulation: the command that returned 170721863383 MIST. */
function withLeft(mist: bigint) {
  const exchanges = recorded();
  const { outputs } = exchanges[SIMULATE]!.response.data.simulateTransaction;
  const u64 = (value: bigint) => toBase64(bcs.u64().serialize(value).toBytes());
  const left = outputs.find((o: any) => o.returnValues?.[0]?.value.bcs === u64(170_721_863_383n)); // eslint-disable-line @typescript-eslint/no-explicit-any
  left.returnValues[0].value.bcs = u64(mist);
  return exchanges;
}

afterEach(() => vi.unstubAllGlobals());

test('recorded response: the difference is printed, the check is green', async () => {
  const { ok, report } = await run(recorded());
  expect(ok).toBe(true);
  expect(report).toContain('difference 0.010%, limit 0.5%  ok');
});

// curveSui of the recording is 170705541537, and 0.5% of it is 853527708 MIST.
test.each([
  ['above', 171_559_069_245n],
  ['below', 169_852_013_829n],
])('the simulation is %s the curve by 0.5%: red', async (_, mist) => {
  const { ok, report } = await run(withLeft(mist));
  expect(ok).toBe(false);
  expect(report).toContain('MISMATCH');
});

test('a zero remainder is not completed, not green', async () => {
  const { ok, report } = await run(withLeft(0n));
  expect(ok).toBe(false);
  expect(report).toContain('failed: leftSui = 0');
});

test('the simulation failed: not completed, with a reason', async () => {
  const exchanges = recorded();
  exchanges[SIMULATE]!.response.data.simulateTransaction = {
    effects: { status: 'FAILURE', executionError: { message: 'Insufficient coin balance' } },
    outputs: null,
  };
  const { ok, report } = await run(exchanges);
  expect(ok).toBe(false);
  expect(report).toMatch(/failed: .*Insufficient coin balance/);
});
