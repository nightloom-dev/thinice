// Сборка байтов свопа через guard для видео (SPEC §7.4, A-34, AC-9). Подписывает `sui` CLI: ключей здесь нет.
import { bcs } from '@mysten/sui/bcs';
import type { ClientWithCoreApi } from '@mysten/sui/client';
import { Transaction } from '@mysten/sui/transactions';
import { SUI_TYPE_ARG, toBase64 } from '@mysten/sui/utils';
import { buildSwap, type SwapDeps } from '../lib/swap.ts';

export const DEFAULT_USD = 1;
export const MAX_USD = 5; // потолок суммы: скрипт тратит настоящие деньги
export const GAS_BUDGET = 50_000_000n; // 0.05 SUI

export interface AbortInput {
  sender: string;
  coinType: string;
  amountUsd: number;
  /** true — обычный успешный своп, false — `min_out` выше котировки. */
  ok: boolean;
}

/** `min_out` в guard::open поднимаем до 150% котировки; проверка routerSwap остаётся с обычным проскальзыванием. */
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
  if (!(amountUsd > 0 && amountUsd <= MAX_USD)) throw new Error(`Сумма должна быть от 0 до ${MAX_USD} USDC`);

  const swap = await buildSwap(deps, input);
  if (!swap.ok) throw new Error(swap.reason);

  let json = swap.tx;
  let minOut = BigInt(swap.minOut);
  if (!ok) {
    minOut = (BigInt(swap.expectedOut) * 3n) / 2n;
    json = raiseMinOut(json, minOut);
    const { error } = await sui.simulate(Transaction.from(json), { sender, checksEnabled: true });
    // Байты отдаём, только если отменит именно guard::close с ETooLittleOut.
    if (!/::guard::close'.*abort code: 3\b/.test(error ?? '')) {
      throw new Error(`Ждали отмену ETooLittleOut, симуляция ответила: ${error ?? 'успех'}`);
    }
  }

  // tx.build({ client }) симулирует с проверками и на отмене падает: разрешаем только команды, газ задаём сами.
  const tx = Transaction.fromKind(await Transaction.from(json).build({ client, onlyTransactionKind: true }));
  const { objects } = await client.core.listCoins({ owner: sender, coinType: SUI_TYPE_ARG });
  let funded = 0n;
  const payment: typeof objects = [];
  for (const coin of objects) {
    if (funded >= GAS_BUDGET) break;
    payment.push(coin);
    funded += BigInt(coin.balance);
  }
  if (funded < GAS_BUDGET) throw new Error(`Нужны монеты SUI на газ: ${GAS_BUDGET} MIST`);
  tx.setSender(sender);
  tx.setGasPrice((await client.core.getReferenceGasPrice()).referenceGasPrice);
  tx.setGasBudget(GAS_BUDGET);
  tx.setGasPayment(payment.map(({ objectId, version, digest }) => ({ objectId, version, digest })));
  tx.setExpiration({ None: true });

  return { bytes: toBase64(await tx.build()), sender, ok, minOut, expectedOut: BigInt(swap.expectedOut) };
}

/** Одна вставка в терминал: у сделки срок 60 с, копировать подпись руками не успеть. */
export function report({ bytes, sender, ok, minOut, expectedOut }: Awaited<ReturnType<typeof prepare>>): string {
  return [
    ok ? 'Успешный своп через guard' : 'Отменённый своп: guard::close, ETooLittleOut; спишется только газ',
    `Отправитель: ${sender}`,
    `Котировка: ${expectedOut}, min_out: ${minOut}, бюджет газа: ${GAS_BUDGET} MIST`,
    '',
    'Выполнить сразу (срок сделки 60 с):',
    `TX='${bytes}'`,
    `SIG=$(sui keytool sign --address ${sender} --data "$TX" --json | jq -r .suiSignature) && sui client execute-signed-tx --tx-bytes "$TX" --signatures "$SIG"`,
  ].join('\n');
}
