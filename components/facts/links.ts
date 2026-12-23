// Чем связаны кошельки и что с их монетами за сутки — словами. Без React: файл берут и clusters, и facts.
import type { Cluster } from '../../src/contracts';

export const LINK_WORDS: Record<Cluster['links'][number]['type'], string> = {
  funding: 'shared funding source',
  transfer: 'direct token transfer',
  checkpoint: 'bought in the same checkpoint',
  size: 'similar buy size',
};

export function change24h(raw: string, decimals: number | null) {
  const delta = BigInt(raw);
  if (delta === 0n) return 'no change';
  const word = delta < 0n ? 'down' : 'up';
  if (decimals === null) return `${word}, amount unknown`;
  const tokens = Number(delta < 0n ? -delta : delta) / 10 ** decimals;
  return `${word} ${tokens.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 })} tokens`;
}
