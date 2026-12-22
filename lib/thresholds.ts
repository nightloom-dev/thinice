// Percentages are whole percents: 3 means 3%.

export const CRACKING_LOSS_PCT = 3;
export const BROKEN_LOSS_PCT = 15;
export const CRACKING_QUEUE_LOSS_PCT = 15;     // only the queue behind a cluster that was actually found
export const BROKEN_QUEUE_LOSS_PCT = 50;
export const CRACKING_CLUSTER_SUPPLY_PCT = 5;

export const ICE_HOLDS_RATIO = 0.97;
export const GRID_POINTS = 12;
// how far the average price may rise after a retry: up to this the point is clamped, above it dropped
export const CURVE_RISE_MAX_PCT = 1;
// X + Q past the last point of S by a rounding error still counts as that point
export const GRID_EDGE_TOLERANCE_PCT = 0.0001;
export const GRID_MIN_USD = 50;
export const GRID_MAX_USD = 20_000;
export const MAX_CONCURRENT_QUOTES = 6;
export const EXACT_QUOTE_DELAY_MS = 300;
export const QUEUE_PRESETS_PCT = [0.2, 0.5, 1] as const;
export const MAX_SPLIT_STEPS = 5;

export const SUPPLY_SEARCH_OBJECTS = 6;
export const SUPPLY_SEARCH_PATHS = 20;    // fields per object: keeps the query under GRAPHQL_BODY_MAX_BYTES

export const DEFAULT_AMOUNT_USD = 1_000;
export const SLIDER_MIN_USD = 100;
export const SLIDER_MAX_USD = 20_000;
// pick the first ticker match without asking if it has this many times the liquidity of the second
export const TICKER_LIQUIDITY_LEAD = 10;
export const TICKER_MAX_OPTIONS = 5;

export const POOL_FEE_WARN_PCT = 1;
export const PEAK_TOP_RANGE_PCT = 3;
export const PEAK_GROWTH_4H_PCT = 25;
export const LP_OWNER_WARN_PCT = 50;
export const LP_POSITIONS_MAX = 500;    // read sequentially by GRAPHQL_PAGE: 10 pages, about 3 s
export const VOLUME_MIRROR_TOLERANCE_PCT = 5;
export const VOLUME_MIRROR_WARN_PCT = 50;
export const VOLUME_TOP_SELLERS = 10;
export const EXIT_VOLUME_PCT = 5;   // share of daily volume that can be sold without moving the price much

export const EARLY_TRANSACTIONS = 200;   // only those that moved the coin
export const EARLY_PAGES_MAX = 20;        // pages of pool history searched for those 200, about 0.5 s each
export const EARLY_BUYERS_MAX = 100;
export const ADDRESS_BATCH = 10;
export const FIRST_TRANSACTIONS_PER_ADDRESS = 3;
export const TRANSFER_HOPS_MAX = 2;
export const CLOSE_SIZE_PCT = 10;
export const HUB_RECIPIENTS = 50;
export const CLUSTER_MIN_ADDRESSES = 3;
export const GRAPH_MAX_NODES = 100;
export const GRAPHQL_PAGE = 50;         // the node's page limit
export const GRAPHQL_BODY_MAX_BYTES = 5_000;   // the node rejects longer request bodies
export const SENT_PER_WALLET = 20;      // first transactions sent by an address, searched for transfers
export const HUB_TRANSACTIONS = 200;
export const HUB_CHECKS = 120;  // LOFI needs 97, and the whole cluster search then takes 10 s of the 12 s budget
export const CHECKPOINT_RATE_SAMPLE = 300_000;   // in checkpoints
export const CHECKPOINT_WINDOW_SLACK = 1.25;     // margin on the 24 h window, because the checkpoint rate is uneven

export const SLIPPAGE_PCT = 1;
export const MAX_POOL_FEE_PCT = 1;
export const SLIPPAGE_RANGE_PCT = { min: 0.5, max: 10, step: 0.5 };
export const MAX_POOL_FEE_RANGE_PCT = { min: 0.3, max: 3, step: 0.1 };
export const SWAP_DEADLINE_MS = 60_000;
export const QUOTE_STALE_MS = 15_000;

export const WALLET_MAX_POSITIONS = 30;
export const WALLET_MIN_POSITION_USD = 1;
export const WALLET_IS_MARKET_PCT = 50;
export const HISTORY_DAYS = 90;
export const HISTORY_MAX_TRANSACTIONS = 300;
export const HISTORY_DETAILS_BATCH = 10;   // transactions with objectChanges per query: the response is megabytes
export const METADATA_BATCH = 7;          // coinMetadata per query: up to 3 reads per coin, the node allows 21
export const GAS_NOISE_SUI = 0.05;
export const CANDLES_MAX = 1_000;          // GeckoTerminal's limit per request
// stop asking for candles after this: the report has 15 s, trade history takes up to 6
export const WALLET_PRICES_BUDGET_MS = 7_000;
// after this /api/v1/check answers with a preliminary verdict; the curve still has to fit into 15 s
export const CHECK_CLUSTERS_BUDGET_MS = 10_000;
// after this /api/token reports LP and volume as unknown: LP takes 1.6 s for LOFI, 2.8 s for WAL
export const LP_VOLUME_BUDGET_MS = 4_000;
export const THIN_ICE_PCT = 5;
export const TILT_WINDOW_MIN = 30;
export const TILT_LOSS_PCT = 10;
export const TILT_LOSS_USD = 50;
export const CHEAP_POOL_LIQUIDITY_PCT = 20;

export const RESOLVE_CACHE_TTL_SEC = 300;
export const TOKEN_CACHE_TTL_SEC = 60;
export const CURVE_CACHE_TTL_SEC = 30;
export const CLUSTERS_CACHE_TTL_SEC = 600;
export const WALLET_CACHE_TTL_SEC = 300;
export const WALLET_PARTIAL_CACHE_TTL_SEC = 30;
export const CARD_TTL_SEC = 7_776_000;   // 90 days
export const STALE_TTL_SEC = 86_400;     // how long an expired response may be served when the source is down

export const AI_MAX_CHARS = 4_000;
export const AI_TIMEOUT_MS = 8_000;
export const RATE_CHECKS_PER_MIN = 30;
// other requests of the same screen, up to 6 each; only one route per screen counts as a check
export const RATE_SCREEN_PER_MIN = 200;
export const RATE_AI_PER_MIN = 10;
export const RETRIES_ON_429 = 2;
export const GECKO_PRICE_BATCH = 30;   // GeckoTerminal's limit per request
export const HOUR_MS = 3_600_000;
export const WEEK_HOURS = 168;

export const CHART_SHORT_HOURS = 48;
export const PRICE_BAND_PCT = 2;
export const WALLET_PERIODS_DAYS = [7, 30] as const;

export const SUI_DROP_PCT = 10;
export const SCREEN_STALE_MS = 600_000;
