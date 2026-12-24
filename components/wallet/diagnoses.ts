// Названия и объяснения ошибок. Отдельно от экранов: их берут кошелёк, разбор сделки и components/ink/mistake.tsx (INV-8).
import type { Diagnosis } from '../../src/contracts';

export const DIAGNOSES: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Thin ice',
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
 * Что нужно проверке из `TradeReport.unchecked`. Причину отчёт не называет (ADR-0028), поэтому фраза верна для каждого
 * случая, когда `diagnoseTrades` кладёт сюда проверку. «This check», а не «It»: «it» рядом — чужой кошелёк.
 */
export const NEEDS: Record<Diagnosis['kind'], string> = {
  // Пул не Cetus, или сделка сдвинула цену, а её суммы в долларах нет.
  thin_ice: 'This check needs the price in a Cetus pool before and after the trade, and the amount in dollars.',
  // Сутки не прошли, мало истории, или нет цены монеты, оплаты либо второй монеты пула.
  fomo: 'This check needs hourly dollar prices of the coins in this trade, for a day before it and a day after.',
  // Нет цены у сделки с одной из этих монет, или проданное куплено не в этой истории.
  tilt: 'This check needs dollar prices for the trades in this coin and in the coins sold shortly before, and what those coins had cost.',
  // Пул не Cetus, нет списка пулов или комиссии, или пул дороже соседних, а суммы в долларах нет.
  overpaid_pool: 'This check needs the Cetus pool of the trade, today’s fees of that pool and of others for the same pair, and the amount in dollars.',
};
