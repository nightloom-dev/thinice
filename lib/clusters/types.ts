// Сырые данные о первых покупателях (SPEC §5.3, шаги 2–4): заполняет сборщик, читает links.ts.

export interface Buyer {
  address: string;       // одна запись на адрес: первая покупка
  checkpoint: number;
  amount: bigint;        // сколько монет куплено, минимальные единицы, > 0
}

export interface Transfer { from: string; to: string }   // прямая пересылка монеты, не своп

export interface RawClusterData {
  buyers: Buyer[];
  /** Покупатель → отправитель его первого входящего SUI. Неизвестен — записи нет. */
  funders: Map<string, string>;
  /**
   * Источник денег → получатели из его последних 200 транзакций (повторы допустимы). Нужен для источников,
   * общих для двух покупателей или самих покупающих. Нет записи — хаб не исключён, связь не строим.
   */
  funderRecipients: Map<string, string[]>;
  /** Пересылки монеты покупателями, создателем и получателями от них. */
  transfers: Transfer[];
}
