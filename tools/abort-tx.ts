// Builds the bytes of a guarded swap. Signing is left to the `sui` CLI: no keys here.
import { bcs } from '@mysten/sui/bcs';
import type { ClientWithCoreApi } from '@mysten/sui/client';
import { Transaction } from '@mysten/sui/transactions';
import { SUI_TYPE_ARG, toBase64 } from '@mysten/sui/utils';
import { buildSwap, type SwapDeps } from '../lib/swap.ts';

export const DEFAULT_USD = 1;
export const MAX_USD = 5;
export const GAS_BUDGET = 50_000_000n; // 0.05 SUI

export interface AbortInput {
  sender: string;
  coinType: string;
  amountUsd: number;
  /** true: a normal swap that succeeds; false: `min_out` above the quote. */
  ok: boolean;
}

/** Only guard::open is changed: routerSwap keeps its usual slippage check. */
function raiseMinOut(json: string, minOut: bigint): string {
  const data = JSON.parse(json) as {
    commands: { MoveCall?: { function: string; arguments: { Input: number }[] } }[];
    inputs: { Pure?: { bytes: string } }[];
  };
  const open = data.commands.find((c) => c.MoveCall?.function === 'open')!.MoveCall!;
  data.inputs[open.arguments[0]!.Input]!.Pure!.bytes = bcs.u64().serialize(minOut).toBase64();
  return JSON.stringify(data);
}

export async function prepare(deps: SwapDeps & { client: ClientWithCoreApi }, { ok, ...input }: AbortInput) {
  const { sui, client } = deps;
  const { sender, amountUsd } = input;
  if (!(amountUsd > 0 && amountUsd <= MAX_USD)) throw new Error(`The amount must be between 0 and ${MAX_USD} USDC`);

  const swap = await buildSwap(deps, input);
  if (!swap.ok) throw new Error(swap.reason);

  let json = swap.tx;
  let minOut = BigInt(swap.minOut);
  if (!ok) {
    minOut = (BigInt(swap.expectedOut) * 3n) / 2n;
    json = raiseMinOut(json, minOut);
    const { error } = await sui.simulate(Transaction.from(json), { sender, checksEnabled: true });
    // Any other abort would not prove that guard::close works.
    if (!/::guard::close'.*abort code: 3\b/.test(error ?? '')) {
      throw new Error(`Expected an ETooLittleOut abort, the simulation returned: ${error ?? 'success'}`);
    }
  }

  // tx.build({ client }) simulates with checks and throws on the abort, so only the commands use it.
  const tx = Transaction.fromKind(await Transaction.from(json).build({ client, onlyTransactionKind: true }));
  const { objects } = await client.core.listCoins({ owner: sender, coinType: SUI_TYPE_ARG });
  let funded = 0n;
  const payment: typeof objects = [];
  for (const coin of objects) {
    if (funded >= GAS_BUDGET) break;
    payment.push(coin);
    funded += BigInt(coin.balance);
  }
  if (funded < GAS_BUDGET) throw new Error(`SUI coins needed for gas: ${GAS_BUDGET} MIST`);
  tx.setSender(sender);
  tx.setGasPrice((await client.core.getReferenceGasPrice()).referenceGasPrice);
  tx.setGasBudget(GAS_BUDGET);
  tx.setGasPayment(payment.map(({ objectId, version, digest }) => ({ objectId, version, digest })));
  tx.setExpiration({ None: true });

  return { bytes: toBase64(await tx.build()), sender, ok, minOut, expectedOut: BigInt(swap.expectedOut) };
}

export function report({ bytes, sender, ok, minOut, expectedOut }: Awaited<ReturnType<typeof prepare>>): string {
  return [
    ok ? 'Successful swap through the guard' : 'Aborted swap: guard::close, ETooLittleOut; only gas is charged',
    `Sender: ${sender}`,
    `Quote: ${expectedOut}, min_out: ${minOut}, gas budget: ${GAS_BUDGET} MIST`,
    '',
    'Run right away (the trade expires in 60 s):',
    `TX='${bytes}'`,
    `SIG=$(sui keytool sign --address ${sender} --data "$TX" --json | jq -r .suiSignature) && sui client execute-signed-tx --tx-bytes "$TX" --signatures "$SIG"`,
  ].join('\n');
}
