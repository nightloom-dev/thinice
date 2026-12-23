// Названия причин вердикта (SPEC §12): считает lib/verdict.
import type { Verdict } from '../../src/contracts';

export const REASON_NAMES: Record<Verdict['reason']['checkId'], string> = {
  mint: 'Mint rights',
  freeze: 'Freeze rights',
  upgrade: 'Upgrade rights',
  sellable: 'Selling',
  clusters: 'Linked wallets',
  entry: 'Entry timing',
  pool_fee: 'Pool fee',
  lp: 'Liquidity ownership',
  volume: 'Trading volume',
  exit: 'Exit price',
  queue: 'Exit queue',
};
