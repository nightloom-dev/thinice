// Названия и объяснения ошибок. Отдельно от экранов: их берут кошелёк, разбор сделки и components/ink/mistake.tsx (INV-8).
import type { Diagnosis } from '../../src/contracts';

export const DIAGNOSES: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Too big',   // «Thin ice» — слова вердикта монеты (ADR-0027), ошибку так не зовём
  fomo: 'FOMO',
  tilt: 'Tilt',
  overpaid_pool: 'Overpaid pool',
};

/** Ошибка в заголовке разбора: «$11 lost to a thin pool». */
export const LOST_TO: Record<Diagnosis['kind'], string> = {
  thin_ice: 'a thin pool',
  fomo: 'FOMO',
  tilt: 'tilt',
  overpaid_pool: 'a costly pool',
};

/** Что это за ошибка, рядом с названием: и до ответа, и когда её не нашли. Смысл — тот же, что у WHY. */
export const MEANS: Record<Diagnosis['kind'], string> = {
  thin_ice: 'A buy too large for its pool.',
  fomo: 'A buy right after a fast price rise.',
  tilt: 'Buying again soon after selling at a loss.',
  overpaid_pool: 'Another pool of the pair charges less.',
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

/**
 * Чего не хватило проверке из `TradeReport.unchecked`. Причину отчёт не называет (ADR-0028), поэтому фраза верна для каждого
 * случая, когда `diagnoseTrades` кладёт сюда проверку. Сумма сделки известна (`amountKnown`) — её среди недостающего нет.
 * «this check», а не «it»: «it» рядом — чужой кошелёк.
 */
export const NEEDS: Record<Diagnosis['kind'], (amountKnown: boolean) => string> = {
  // Пул не Cetus, или сделка сдвинула цену, а её суммы в долларах нет.
  thin_ice: (amountKnown) => (amountKnown ? 'The pool’s price is missing.' : 'The pool’s price or the trade’s dollar amount is missing.'),
  // Сутки не прошли, мало истории, или нет цены монеты, оплаты либо второй монеты пула.
  fomo: () => 'Some of the hourly prices this check needs are missing.',
  // Нет цены у сделки с одной из этих монет, или проданное куплено не в этой истории.
  tilt: () => 'A dollar price or the cost of coins sold earlier is missing.',
  // Пул не Cetus, нет списка пулов или комиссии, или пул дороже соседних, а суммы в долларах нет.
  overpaid_pool: (amountKnown) => (amountKnown ? 'The pool’s fee is missing.' : 'A pool fee or the trade’s dollar amount is missing.'),
};
