// AC-12 (SPEC §6.4): кривая и симуляция одного пула — оба числа из одного ответа proveQueue (ADR-0017).
import { proveQueue } from '../lib/simulate.ts';
import type { ProofInput } from '../src/contracts/simulate.ts';
import type { SuiReader } from '../src/contracts/sui.ts';
import { LOFI } from './lofi.ts';

// Расхождение от этой доли — провал приёмки.
const LIMIT = 0.005;

// Живой пул Cetus LOFI/SUI: 500 SUI на вход, впереди 1.5M LOFI трёх крупнейших адресных держателей (снимок 22.12).
// ponytail: адреса зашиты; раздадут монеты — проверка покраснеет с причиной, тогда обновить список.
export const LOFI_QUEUE: ProofInput = {
  coinType: LOFI.type,
  pool: '0xd6918afa64d432b84b48088d165b0dda0b7459463a7d66365f7ff890cae22d2d',
  buyMist: 500_000_000_000n,
  sellers: [
    '0x5641ca1eee1e6fc628795ba87836bf04e8536728bb5d2e99cfccdaeba1f60b6b',
    '0x6bbdf87d42d8bf98145afb9d66003a0b27a8bca28949ad9335f3ebba956f9249',
    '0x89065888234811a32f5a238cba6a272de7ca7288779f5119b1ee80d7e3a9b26e',
  ],
  sellTokens: 1_500_000_000_000_000n,
};

export async function compareQueue(sui: SuiReader, input: ProofInput): Promise<{ ok: boolean; report: string }> {
  const proof = await proveQueue(sui, input);
  if (!proof.ok) return { ok: false, report: `не выполнено: ${proof.reason}` };
  const { leftSui, curveSui, soldTokens, checkpoint } = proof;
  // null, пустая строка и ноль — сравнивать не с чем.
  if (!Number(leftSui) || !Number(curveSui)) {
    return { ok: false, report: `не выполнено: leftSui = ${leftSui}, curveSui = ${curveSui}` };
  }
  const diff = Math.abs(Number(leftSui) / Number(curveSui) - 1);
  const ok = diff < LIMIT;
  const report = [
    `чекпоинт ${checkpoint}, продано впереди ${soldTokens}`,
    `симуляция ${leftSui} MIST, кривая ${curveSui} MIST`,
    `расхождение ${(diff * 100).toFixed(3)}% при пороге ${LIMIT * 100}%  ${ok ? 'ok' : 'РАСХОЖДЕНИЕ'}`,
  ].join('\n');
  return { ok, report };
}
