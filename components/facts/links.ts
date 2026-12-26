// Чем связаны кошельки и что с их монетами за сутки — словами. Без React: файл берут и facts, и map.
import type { Cluster } from '../../src/contracts';
import { sharePct } from '../ink/pen.ts';

export const LINK_WORDS: Record<Cluster['links'][number]['type'], string> = {
  funding: 'funded from the same source',
  transfer: 'they sent this coin to each other',
  checkpoint: 'bought at the same moment',
  size: 'bought almost equal amounts',
};
/** Мелко под связями, один раз: связь по деньгам не доказывает общего владельца (SPEC §5.3). */
export const LINK_NOTE = 'A link is a transfer or shared money, not proof of one owner.';

const compact = (raw: bigint, decimals: number) => (Number(raw) / 10 ** decimals).toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

/** Что с монетами группы за сутки, после «Hold»: «300K fewer tokens than a day ago (0.03% of supply)». `supply` — весь выпуск в единицах `raw`; нет его — без доли. */
export function sinceYesterday(raw: string, decimals: number | null, supply?: string | null) {
  const delta = BigInt(raw);
  if (delta === 0n) return 'as many as a day ago';
  const size = delta < 0n ? -delta : delta;
  const way = delta < 0n ? 'fewer' : 'more';
  const share = Number(supply) > 0 ? ` (${sharePct((Number(size) * 100) / Number(supply))} of supply)` : '';
  if (decimals === null) return `${way} than a day ago${share || ', amount unknown'}`;
  return `${compact(size, decimals)} ${way} tokens than a day ago${share}`;
}
