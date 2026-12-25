// Все пороги проекта (INV-12). Значения — из ТЗ, раздел указан рядом. Меняет только лид.
// Проценты — числом процентов: 3 значит 3%. Суммы — в долларах, время — в миллисекундах, если не сказано иное.

// Вердикт, §10
export const CRACKING_LOSS_PCT = 3;            // граница с solid — A-16
export const BROKEN_LOSS_PCT = 15;
export const CRACKING_QUEUE_LOSS_PCT = 15;     // только очередь за найденным кластером
export const BROKEN_QUEUE_LOSS_PCT = 50;
export const CRACKING_CLUSTER_SUPPLY_PCT = 5;

// Кривые, §6
export const ICE_HOLDS_RATIO = 0.97;
export const GRID_POINTS = 12;
export const CURVE_RISE_MAX_PCT = 1;    // рост средней цены после повтора: до 1% точку срезаем, выше — выбрасываем. Живьём до 0.12%
export const GRID_EDGE_TOLERANCE_PCT = 0.0001; // X + Q за последней точкой S на ошибку округления — это сама точка
export const GRID_MIN_USD = 50;
export const GRID_MAX_USD = 20_000;
export const MAX_CONCURRENT_QUOTES = 6;
export const EXACT_QUOTE_DELAY_MS = 300;
export const QUEUE_PRESETS_PCT = [0.2, 0.5, 1] as const;
export const MAX_SPLIT_STEPS = 5;              // §7.1

// Поиск выпуска монеты с обёрнутым TreasuryCap, ADR-0022. Живьём хватало 2 объектов
export const SUPPLY_SEARCH_OBJECTS = 6;
export const SUPPLY_SEARCH_PATHS = 20;    // полей одного объекта: запрос не должен превысить 5000 байт

// Строка ввода и ползунок, §4, §12
export const DEFAULT_AMOUNT_USD = 1_000;
export const SLIDER_MIN_USD = 100;
export const SLIDER_MAX_USD = 20_000;
export const TICKER_LIQUIDITY_LEAD = 10;       // первый вариант берём сами, если он во столько раз больше второго
export const TICKER_MAX_OPTIONS = 5;

// Ликвидность и вход, §5.5, §5.6
export const POOL_FEE_WARN_PCT = 1;
export const PEAK_TOP_RANGE_PCT = 3;
export const PEAK_GROWTH_4H_PCT = 25;
// P1, ADR-0010, A-39
export const LP_OWNER_WARN_PCT = 50;
export const LP_POSITIONS_MAX = 500;    // позиций пула читаем подряд по GRAPHQL_PAGE: 10 страниц, около 3 с (замер 2026-12-22)
export const VOLUME_MIRROR_TOLERANCE_PCT = 5;
export const VOLUME_MIRROR_WARN_PCT = 50;
export const VOLUME_TOP_SELLERS = 10;
export const EXIT_VOLUME_PCT = 5;   // столько оборота за сутки можно продать, почти не двигая цену: счёт дней выхода (ADR-0032)

// Кластеры, §5.3
export const EARLY_TRANSACTIONS = 200;   // считаем только те, что двигали монету: ADR-0020
export const EARLY_PAGES_MAX = 20;        // страниц истории пула в поисках этих 200, около 0.5 с на страницу
export const EARLY_BUYERS_MAX = 100;
export const ADDRESS_BATCH = 10;
export const FIRST_TRANSACTIONS_PER_ADDRESS = 3;
export const TRANSFER_HOPS_MAX = 2;
export const CLOSE_SIZE_PCT = 10;
export const HUB_RECIPIENTS = 50;
export const CLUSTER_MIN_ADDRESSES = 3;
export const GRAPH_MAX_NODES = 100;     // узлов в графе кластеров, §3
export const GRAPHQL_PAGE = 50;         // потолок страницы GraphQL
export const GRAPHQL_BODY_MAX_BYTES = 5_000;   // тело запроса длиннее нода отклоняет (2026-12-22)
export const SENT_PER_WALLET = 20;      // первые отправленные транзакции адреса, где ищем пересылки
export const HUB_TRANSACTIONS = 200;    // «последние 200 транзакций», шаг 6
export const HUB_CHECKS = 120;          // сколько адресов проверяем на хаб: у LOFI их 97, вся проверка кластеров — 10 с из 12
export const CHECKPOINT_RATE_SAMPLE = 300_000;   // по стольким последним чекпоинтам меряем их темп
export const CHECKPOINT_WINDOW_SLACK = 1.25;     // запас окна «за сутки» на неровный темп

// Своп, §7.2
export const SLIPPAGE_PCT = 1;
export const MAX_POOL_FEE_PCT = 1;
export const SLIPPAGE_RANGE_PCT = { min: 0.5, max: 10, step: 0.5 };       // кнопки − и + «Price can move»
export const MAX_POOL_FEE_RANGE_PCT = { min: 0.3, max: 3, step: 0.1 };    // кнопки − и + «Fee at most»
export const SWAP_DEADLINE_MS = 60_000;
export const QUOTE_STALE_MS = 15_000;

// Кошелёк, §11
export const WALLET_MAX_POSITIONS = 30;
export const WALLET_MIN_POSITION_USD = 1;
export const WALLET_IS_MARKET_PCT = 50;
export const HISTORY_DAYS = 90;
export const HISTORY_MAX_TRANSACTIONS = 300;
export const HISTORY_DETAILS_BATCH = 10;   // транзакций с objectChanges в одном запросе: ответ весит мегабайты
export const METADATA_BATCH = 7;          // coinMetadata в одном запросе: до 3 чтений на монету, нода принимает 21 (2026-12-22)
export const GAS_NOISE_SUI = 0.05;
export const CANDLES_MAX = 1_000;          // часовых свечей в одном запросе: потолок GeckoTerminal
export const WALLET_PRICES_BUDGET_MS = 7_000;   // дольше свечи не запрашиваем: отчёт — 15 с (§9), история сделок — до 6
export const CHECK_CLUSTERS_BUDGET_MS = 10_000; // /api/v1/check ждёт кластеры, потом ответ предварительный: p95 15 с (§9), после ещё кривая
export const LP_VOLUME_BUDGET_MS = 4_000; // /api/token ждёт LP и сделки, потом unknown: LP у LOFI 1.6 с, у WAL 2.8 с (замер 22.12), главная цифра — 5 с (SPEC §9)
export const THIN_ICE_PCT = 5;
export const TILT_WINDOW_MIN = 30;
export const TILT_LOSS_PCT = 10;
export const TILT_LOSS_USD = 50;
export const CHEAP_POOL_LIQUIDITY_PCT = 20;

// Кэш маршрутов, §9, и карточка, §11.3, в секундах
export const RESOLVE_CACHE_TTL_SEC = 300;
export const TOKEN_CACHE_TTL_SEC = 60;
export const CURVE_CACHE_TTL_SEC = 30;
export const CLUSTERS_CACHE_TTL_SEC = 600;
export const WALLET_CACHE_TTL_SEC = 300;
export const WALLET_PARTIAL_CACHE_TTL_SEC = 30; // источник цен ответил не на всё: спросить снова скоро, не через WALLET_CACHE_TTL_SEC
export const CARD_TTL_SEC = 7_776_000;   // 90 дней
export const STALE_TTL_SEC = 86_400;     // сколько просроченный ответ годится при отказе источника, §13

// AI и лимиты, §8, §13
export const AI_MAX_CHARS = 4_000;
export const AI_TIMEOUT_MS = 8_000;
export const RATE_CHECKS_PER_MIN = 30;
export const RATE_SCREEN_PER_MIN = 200; // остальные запросы того же экрана: до 6 на экран, единицу проверки тратит один маршрут
export const RATE_AI_PER_MIN = 10;
export const RETRIES_ON_429 = 2;
export const GECKO_PRICE_BATCH = 30;   // адресов в одном запросе token_price, лимит GeckoTerminal
export const HOUR_MS = 3_600_000;
export const WEEK_HOURS = 168;         // окно range7dPct и число свечей в запросе

// Экраны по макету, ADR-0027
export const CHART_SHORT_HOURS = 48;   // второй период графика — WEEK_HOURS
export const PRICE_BAND_PCT = 2;       // ширина полосы «Orders in the pool»
export const WALLET_PERIODS_DAYS = [7, 30] as const;

// Печать и перо, ADR-0031
export const SUI_DROP_PCT = 10;        // исход «SUI falls 10%»: выручка в SUI-пулах дешевеет на столько же
export const SCREEN_STALE_MS = 600_000; // проверка старше — полоса «Checked N minutes ago» и «Check again»
