// Названия и объяснения ошибок. Отдельно от экранов: их берут кошелёк, разбор сделки и components/ink/mistake.tsx (INV-8).
import type { Diagnosis } from '../../src/contracts';

export const DIAGNOSES: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Thin ice',
  fomo: 'FOMO',
  tilt: 'Tilt',
  overpaid_pool: 'Overpaid pool',
};

/** Чужой кошелёк «you» не называем. */
export const WHY: Record<Diagnosis['kind'], (who: 'you' | 'it') => string> = {
  thin_ice: () => 'The buy was large for this pool and pushed its own price up.',
  fomo: (who) => `${who === 'you' ? 'You' : 'It'} bought near the top of the day’s range, right after a fast price rise.`,
  tilt: (who) => `Soon after selling at a loss ${who} bought again, with at least as much money.`,
  overpaid_pool: () => 'A pool of the same pair charges a lower fee (compared with today’s fees).',
};

/** Совет к найденной ошибке, после объяснения. */
export const NEXT_TIME: typeof WHY = {
  thin_ice: () => 'Next time, buy less or split the buy.',
  fomo: (who) => `Next time, look at the day’s range before ${who === 'you' ? 'you buy' : 'buying'}.`,
  tilt: (who) => `Next time, wait before ${who === 'you' ? 'you buy' : 'buying'} again.`,
  overpaid_pool: () => 'Next time, set a lower pool fee limit in the order.',
};
