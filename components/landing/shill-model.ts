// «Shill us» (DESIGN.md «Лендинг `/`»): слова поста и что о них говорит снимок. React нет.
import { CRACKING_CLUSTER_SUPPLY_PCT } from '../../lib/thresholds.ts';
import type { Snapshot } from '../demo';
import { backText, count, type Ice, iceOf, sharePct } from '../ink/pen.ts';
import { largestLinked, outcomeLevel } from '../token-screen/model';
import { times } from './layout.ts';
import { check, rows } from './model.ts';

const sums: Record<string, number> = { 'Aped $500': 500, 'Aped $3k': 3_000, 'Aped $20k': 20_000 };
const doxxed = 'Doxxed dev';

/** Из чего читатель складывает пост. */
export const words = {
  early: ['Hidden gem', 'Still early', 'Nobody is watching'],
  team: ['Based team', doxxed, 'No rug'],
  size: Object.keys(sums),
  moon: ['2x soon', '10x soon', '100x soon'],
};
export type Claim = keyof typeof words;
export type Say = Record<Claim, string>;

/** Ответ пером. `pen` нет — не проверено. `ice` нет — слова не зачёркнуты: снимок им не противоречит, но и не подтверждает. */
export interface Answer { pen?: string; ice?: Ice; solid?: boolean }

/** Связанные кошельки: сколько их и какая у них доля; проверка неполная — только «не меньше стольких». Пустая группа и непроверенные кошельки — не «no linked wallets». */
function early({ clusters, sells }: Snapshot): Answer {
  const group = largestLinked(clusters), unfinished = clusters.check.status === 'unknown';
  if (group && sells.length) {
    const wallets = count(sells.length, 'linked wallet');
    return {
      pen: unfinished ? `at least ${wallets}` : `${wallets} hold${sells.length === 1 ? 's' : ''} ${sharePct(group.supplyPct)}`,
      ice: group.supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT ? 'cracks' : undefined,
    };
  }
  if (unfinished) return {};
  return { pen: group ? 'linked wallets hold 0%' : 'no linked wallets' };
}

/** Право создателя или его крупная доля. Имя и честность команды не проверяет никто: без находки ответа нет, а не «чисто». */
function team({ token, clusters }: Snapshot, word: string): Answer {
  const creator = clusters.clusters.find((c) => c.kind === 'creator');
  if (word !== doxxed) {
    if (token.rights.checks.some((c) => c.id === 'mint' && c.status === 'danger')) return { pen: 'can mint more', ice: 'cracks' };
    if (creator && creator.supplyPct >= CRACKING_CLUSTER_SUPPLY_PCT) return { pen: `creator holds ${Math.round(creator.supplyPct)}%`, ice: 'cracks' };
  }
  return { pen: 'can’t be checked' };
}

/** Во сколько раз вернётся, если крупные продавцы выйдут раньше: худший из посчитанных исходов. Рост не подтверждает ничто, поэтому черта есть всегда. */
function moon(coin: Snapshot, amountUsd: number): Answer {
  const { outcomes, ownUsd } = check(coin, amountUsd);
  const [worst] = outcomes.flatMap(({ id, usd, atMost }) => (id === 'you' || usd === null ? [] : [{ usd, atMost }])).sort((a, b) => a.usd - b.usd);
  if (!worst) return {};
  return {
    // С «under» слов было бы шесть, а перу можно пять.
    pen: `${times(worst.usd / amountUsd, worst.atMost)} ${worst.atMost ? 'after they sell' : 'if they sell first'}`,
    ice: iceOf(outcomeLevel(amountUsd, worst.usd, ownUsd, true), true),
  };
}

export function answers(coin: Snapshot, say: Say): Record<Claim, Answer> {
  const amountUsd = sums[say.size]!;
  const { sumUsd, atMost, ice, solid } = rows([coin], amountUsd)[0]!;
  return {
    early: early(coin),
    team: team(coin, say.team),
    size: sumUsd === null ? {} : { pen: `${backText(sumUsd, atMost)} back`, ice, solid },
    moon: moon(coin, amountUsd),
  };
}
