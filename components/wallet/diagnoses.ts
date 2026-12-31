import type { Diagnosis } from '../../src/contracts';

export const DIAGNOSES: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Too big',
  fomo: 'FOMO',
  tilt: 'Tilt',
  overpaid_pool: 'Overpaid pool',
};

export const LOST_TO: Record<Diagnosis['kind'], string> = {
  thin_ice: 'its size',
  fomo: 'FOMO',
  tilt: 'tilt',
  overpaid_pool: 'a costly pool',
};

export const MEANS: Record<Diagnosis['kind'], string> = {
  thin_ice: 'A buy too large for its pool.',
  fomo: 'A buy right after a fast price rise.',
  tilt: 'Buying again soon after selling at a loss.',
  overpaid_pool: 'Another pool of the pair charges less.',
};

/** The same in one sentence: until the trades are read, nobody knows which of them were found. */
export const LOOKING_FOR = 'We look for four mistakes: a buy too large for its pool, a buy right after a fast price rise, '
  + 'buying again soon after a loss, and a pool that charges more than another one.';

export const WHY: Record<Diagnosis['kind'], (who: 'you' | 'it') => string> = {
  thin_ice: () => 'The buy was large for this pool and pushed its own price up.',
  fomo: (who) => `${who === 'you' ? 'You' : 'It'} bought near the top of the day’s range, right after a fast price rise.`,
  tilt: (who) => `Soon after selling at a loss ${who} bought again, with at least as much money.`,
  overpaid_pool: () => 'A pool of the same pair charges a lower fee (compared with today’s fees).',
};

export const NEXT_TIME: typeof WHY = {
  thin_ice: () => 'Next time, buy less or split the buy.',
  fomo: (who) => `Next time, look at the day’s range before ${who === 'you' ? 'you buy' : 'buying'}.`,
  tilt: (who) => `Next time, wait before ${who === 'you' ? 'you buy' : 'buying'} again.`,
  overpaid_pool: () => 'Next time, set a lower pool fee limit in the order.',
};

/**
 * The report gives no reason, so each phrase has to be true for every case in which `diagnoseTrades` puts the
 * check there. `amountKnown`: the amount is not what was missing.
 */
export const NEEDS: Record<Diagnosis['kind'], (amountKnown: boolean) => string> = {
  // Not a Cetus pool, or the trade moved the price and its dollar amount is unknown.
  thin_ice: (amountKnown) => (amountKnown ? 'The pool’s price is missing.' : 'The pool’s price or the trade’s dollar amount is missing.'),
  // A day hasn't passed, the history is short, or a price is missing: of the coin,
  // the payment or the pool's other coin.
  fomo: () => 'Some of the hourly prices this check needs are missing.',
  // A trade with one of these coins has no price, or the coins sold were bought before this history.
  tilt: () => 'A dollar price or the cost of coins sold earlier is missing.',
  // Not a Cetus pool, no pool list or fee, or the pool costs more than others and the dollar amount is unknown.
  overpaid_pool: (amountKnown) => (amountKnown ? 'The pool’s fee is missing.' : 'A pool fee or the trade’s dollar amount is missing.'),
};
