// Эталон $LOFI (SPEC §6.2, AC-18): сверка потерь «цена вернулась» по кривым. Без сети.
import { returnedUsd } from '../lib/curve.ts';
import type { Curves } from '../src/contracts/curve.ts';

export const LOFI = {
  type: '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI',
  decimals: 9,
  supply: 1_000_000_000,
};

// Вход в долларах и потеря в процентах: таблица SPEC §6.2 на 22.12.
export const REFERENCE: [usd: number, lossPct: number][] = [
  [100, 1.6], [500, 3.1], [1_000, 4.5], [2_000, 7.3], [5_000, 14.9], [10_000, 25.3], [20_000, 41.2],
];

/**
 * Допуск в процентных пунктах потери: max(absolutePp, relative × эталон). Доллары не сверяем: цена уйдёт.
 * Потеря состоит из комиссии маршрута (почти не меняется: absolutePp покрывает смену пулов и интерполяцию
 * между точками сетки) и влияния на цену, которое растёт вместе с входом и меняется с ликвидностью пула —
 * отсюда относительная часть.
 */
export const TOLERANCE = { absolutePp: 0.6, relative: 0.1 };

export function compare(curves: Curves): { ok: boolean; report: string } {
  let ok = true;
  const lines = REFERENCE.map(([usd, expected]) => {
    const back = returnedUsd(curves, usd);
    const loss = back === null ? null : (1 - back / usd) * 100;
    const allowed = Math.max(TOLERANCE.absolutePp, TOLERANCE.relative * expected);
    const fits = loss !== null && Math.abs(loss - expected) <= allowed;
    ok &&= fits;
    return [
      `$${usd}`,
      back === null ? '—' : `$${back.toFixed(2)}`,
      `${expected.toFixed(1)}%`,
      loss === null ? '—' : `${loss.toFixed(1)}%`,
      loss === null ? '—' : (loss - expected).toFixed(1),
      `±${allowed.toFixed(1)}`,
      fits ? 'ok' : 'РАСХОЖДЕНИЕ',
    ];
  });
  const head = ['Вход', 'На руки', 'Эталон', 'Потеря', 'Разница, п.п.', 'Допуск', 'Итог'];
  const report = [head, ...lines].map((row) => row.map((cell, i) => cell.padEnd(i ? 13 : 8)).join(' ').trimEnd());
  return { ok, report: report.join('\n') };
}
