// Расчёт лендинга (DESIGN.md «Лендинг `/`») поверх снимка components/demo/snapshot.json: сеть не нужна, React нет.
import { queueUsd, returnedUsd } from '../../lib/curve.ts';
import { CRACKING_CLUSTER_SUPPLY_PCT } from '../../lib/thresholds.ts';
import type { Snapshot } from '../demo';
import recorded from '../demo/snapshot.json';
import { count, type Ice, iceOf, lossLevel } from '../ink/pen.ts';
import { model, outcomeLevel, toTokens } from '../token-screen/model';

/** Четыре монеты снимка. Первая — LOFI: по ней заголовок и падение. */
export const coins = recorded as unknown as Snapshot[];
/** Сколько вкладывает читатель в примере. */
export const putUsd = 2000;

/** Сколько кошельков группы уже продали и сколько после этого вернётся. */
export interface Step { sold: number; usd: number }

const mostSteps = 6;

/** Падение: связанные кошельки продают по одному, от меньшего остатка к большему. Группы нет или её не посчитать — шагов нет. */
export function fall({ token, curve, sells }: Snapshot, amountUsd: number): { backUsd: number | null; steps: Step[] } {
  const backUsd = returnedUsd(curve, amountUsd);
  const decimals = token.rights.token.decimals ?? NaN;
  let tokens = 0n;
  const each = sells.map((own, i): Step => {
    tokens += BigInt(own);
    return { sold: i + 1, usd: queueUsd(curve, amountUsd, toTokens(String(tokens), decimals)) ?? NaN };
  });
  const last = each.at(-1);
  if (backUsd === null || !last || Number.isNaN(last.usd)) return { backUsd, steps: [] };
  if (each.length <= mostSteps) return { backUsd, steps: each };

  // Ступени ближе всего к равным: цели — равные доли всего падения, шаг — первый кошелёк, после которого сумма не выше цели.
  const steps: Step[] = [];
  for (let i = 1; i < mostSteps; i++) {
    const goal = backUsd - ((backUsd - last.usd) * i) / mostSteps;
    const next = each.slice(steps.at(-1)?.sold ?? 0, -1).find(({ usd }) => usd <= goal);
    if (next) steps.push(next);
  }
  return { backUsd, steps: [...steps, last] };
}

export interface Row { symbol: string; sumUsd: number | null; atMost?: boolean; ice?: Ice; solid: boolean; reason: string }

/** Монета снимка на экране токена: тот же расчёт. */
export const check = ({ token, curve, clusters }: Snapshot, amountUsd: number) => model({
  token: { data: token }, curve: { data: curve }, wider: { data: curve }, clusters: { data: clusters }, amountUsd,
});

/** Список монет: сумма, вердикт и штрих — те же, что на экране токена, и главная причина потери. */
export const rows = (coins: Snapshot[], amountUsd: number) => coins.map((coin): Row => {
  const { token, clusters, sells } = coin;
  const { answer: { sumUsd, atMost, shown }, ownUsd, verdict } = check(coin, amountUsd);
  const solid = verdict?.level === 'solid';
  const linked = count(sells.length, 'linked wallet');
  const creator = clusters.clusters.find((c) => c.kind === 'creator');
  const groupTakesMore = shown === 'linked' && ownUsd !== null && sumUsd !== null && ownUsd - sumUsd > amountUsd - ownUsd;
  const reason = groupTakesMore ? linked
    : token.rights.checks.some((c) => c.id === 'mint' && c.status === 'danger') ? 'Can mint more'
      : ownUsd !== null && lossLevel(amountUsd, ownUsd) !== 'solid' ? 'Thin pool'
        : clusters.check.status === 'unknown' ? 'Linked wallets not checked'
          // Потеря мала и без них, но «No linked wallets» было бы неправдой: крупная доля у создателя, группа с остатком, пустая группа.
          : creator && creator.supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT ? `Creator holds ${Math.round(creator.supplyPct)}%`
            : sells.length ? linked
              : clusters.clusters.some((c) => c.kind === 'linked') ? 'Linked wallets hold 0%' : 'No linked wallets';
  return {
    symbol: token.rights.token.symbol, sumUsd, atMost, solid, reason,
    ice: sumUsd === null ? undefined : iceOf(outcomeLevel(amountUsd, sumUsd, ownUsd, shown !== 'you'), !solid || atMost),
  };
});
