// Умная строка (SPEC §4): тип ввода — регулярными выражениями; свободный текст — в AI-разбор.
import { isValidStructTag, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import type { ParsedInput } from "../src/contracts/ai.ts";
import type { ResolveResult } from "../src/contracts/api.ts";
import type { MarketData, TokenHit } from "../src/contracts/market.ts";
import type { SuiReader } from "../src/contracts/sui.ts";
import { ApiFailure } from "./http.ts";
import { DEFAULT_AMOUNT_USD, METADATA_BATCH, TICKER_LIQUIDITY_LEAD, TICKER_MAX_OPTIONS } from "./thresholds.ts";

export interface ResolveDeps {
  sui: SuiReader;
  market: MarketData;
  /** AI-разбор свободного текста (SPEC §8.1); null или нет функции — разбор без AI. */
  parse?: (text: string) => Promise<(ParsedInput & { truncated: boolean }) | null>;
}

// `500`, `$500`, `1,500`, `1.5k`
const AMOUNT = String.raw`\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?k?`;
// Тикер — одно слово с буквой, с `$` или без, и необязательная сумма.
const TICKER = new RegExp(String.raw`^\$?(?=[^\s$]*\p{L})([\p{L}\p{N}_]{1,20})(?:\s+(${AMOUNT}))?$`, "iu");
const COIN_TYPE = new RegExp(String.raw`^(0x[0-9a-f]{1,64}::\w+::\w+)(?:\s+(${AMOUNT}))?$`, "i");
const ADDRESS = /^0x[0-9a-f]{64}$/i;
export const DIGEST = /^[1-9A-HJ-NP-Za-km-z]{43,44}$/;
const X_LINK = /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:\w+\/)+status\/\d+(?:[/?#]\S*)?$/i;
// Для разбора без AI: сумма только со знаком `$` и целиком (`$10x` и `$1.5m` — не суммы), и любое `$слово`.
const DOLLARS = new RegExp(String.raw`(?=\$)${AMOUNT}(?![\p{L}\p{N}_]|[.,]\d)`, "giu");
const CASHTAG = /\$[\p{L}\p{N}_]+/gu;
// `$2k`, `$10M`, `$10bn`, `$5mm`, `$1t` — деньги, а не тикер, хотя буква в них есть.
const MONEY_TAG = /^\$\d+(?:k|m[mn]?|bn?|tn?)$/i;

function parseAmount(text: string | undefined): number {
  if (!text) return DEFAULT_AMOUNT_USD;
  const value = Number(text.replace(/[$,k]/gi, "")) * (/k$/i.test(text) ? 1_000 : 1);
  if (!(value > 0 && Number.isFinite(value))) throw new ApiFailure("INVALID_INPUT", "Amount must be above zero");
  return value;
}

/** Тикер не уникален: первую монету берём сами только при большом отрыве по ликвидности. Список — по убыванию. */
function pick(hits: TokenHit[], amountUsd: number): ResolveResult {
  const [first, second] = hits;
  const leads = first && (!second ||
    (first.liquidityUsd > 0 && first.liquidityUsd >= TICKER_LIQUIDITY_LEAD * second.liquidityUsd));
  return leads
    ? { kind: "token", coinType: normalizeStructTag(first.coinType), amountUsd }
    : { kind: "choose", options: hits.slice(0, TICKER_MAX_OPTIONS), amountUsd,
        stamp: { source: "GeckoTerminal", at: new Date().toISOString() } };
}

interface Page<T> { pageInfo: { hasNextPage: boolean }; nodes: T[] }
interface Package {
  object: { asMovePackage: { modules: Page<{ name: string; datatypes: Page<{ name: string }> }> } | null } | null;
}

// ponytail: первые 50 модулей и по 50 типов в каждом; крупнее — просим тип монеты, страницы не дочитываем.
const PACKAGE = `query ($address: SuiAddress!) {
  object(address: $address) { asMovePackage { modules(first: 50) {
    pageInfo { hasNextPage }
    nodes { name datatypes(first: 50) { pageInfo { hasNextPage } nodes { name } } }
  } } }
}`;

/** Объекта нет — это кошелёк; пакет — ищем в нём монеты: типы, у которых есть CoinMetadata. */
async function resolveAddress(address: string, { sui, market }: ResolveDeps): Promise<ResolveResult> {
  const { object } = await sui.query<Package>(PACKAGE, { address });
  if (!object) return { kind: "wallet", address };
  if (!object.asMovePackage) return { kind: "unclear" };
  const { modules } = object.asMovePackage;
  // Прочитаны не все страницы — монета за ними может быть нужной или ликвиднее: сами не выбираем.
  if (modules.pageInfo.hasNextPage || modules.nodes.some((module) => module.datatypes.pageInfo.hasNextPage)) {
    throw new ApiFailure("TOKEN_NOT_FOUND", "This package is too large to scan. Paste the coin type.");
  }
  const types = modules.nodes.flatMap((module) =>
    module.datatypes.nodes.map((type) => `${address}::${module.name}::${type.name}`));
  const metadata = await sui.batch<string, { symbol: string | null }>(
    types, (type) => `coinMetadata(coinType: "${type}") { symbol }`, METADATA_BATCH);
  const coins = types.flatMap((coinType, i) => (metadata[i] ? [{ coinType, symbol: metadata[i].symbol ?? "" }] : []));
  const [only] = coins;
  if (!only) throw new ApiFailure("TOKEN_NOT_FOUND", "This package has no coin");
  if (coins.length === 1) return { kind: "token", coinType: only.coinType, amountUsd: DEFAULT_AMOUNT_USD };

  // Монет несколько — то же правило, что для тикера, по их пулам.
  const hits: TokenHit[] = [];
  // Пулы спрашиваем по очереди: лимит запросов у источника жёсткий.
  for (const coin of coins) {
    const pools = await market.pools(coin.coinType);
    if (!pools.length) continue;
    hits.push({
      ...coin,
      liquidityUsd: pools.reduce((sum, pool) => sum + pool.tvlUsd, 0),
      // Хоть у одного пула нет даты — самый старый неизвестен (ADR-0013).
      createdAt: pools.every((pool) => pool.createdAt) ? pools.map((pool) => pool.createdAt).sort()[0]! : null,
    });
  }
  if (!hits.length) throw new ApiFailure("NO_MARKET", "No coin of this package has a market. Paste the coin type.");
  return pick(hits.sort((a, b) => b.liquidityUsd - a.liquidityUsd), DEFAULT_AMOUNT_USD);
}

/**
 * AI недоступен: монета — по единственному `$тикеру` в тексте, сумма — по единственной сумме в долларах.
 * Обещания никто не разбирал, поэтому поста и claims в ответе нет.
 */
export async function resolveWithoutAi(text: string, market: MarketData): Promise<ResolveResult> {
  const amounts: string[] = text.match(DOLLARS) ?? [];
  const tickers = new Map((text.match(CASHTAG) ?? []).flatMap((tag) => {
    const ticker = MONEY_TAG.test(tag) ? undefined : TICKER.exec(tag)?.[1];
    return ticker ? [[ticker.toLowerCase(), ticker] as const] : [];
  }));
  const [ticker, another] = tickers.values();
  if (!ticker || another) return { kind: "unclear" };
  // `$0 fees` — не сумма покупки.
  const [amount, second] = amounts.filter((found) => /[1-9]/.test(found));
  return pick(await market.search(ticker), parseAmount(second ? undefined : amount));
}

/**
 * Свободный текст: AI только достаёт поля, монету выбирает то же правило, что для тикера.
 * Поля модели недоверенные: тип монеты берём, только если он есть в тексте.
 */
async function resolveText(text: string, { parse, market }: ResolveDeps): Promise<ResolveResult> {
  const parsed = await parse?.(text);
  // Адрес кошелька в разборе не возвращается (SPEC §8.1) — "wallet" из свободного текста вести некуда.
  if (!parsed) return resolveWithoutAi(text, market);
  if (parsed.kind === "unclear" || parsed.kind === "wallet") return { kind: "unclear" };

  const amountUsd = parsed.amountUsd !== null && parsed.amountUsd > 0 ? parsed.amountUsd : DEFAULT_AMOUNT_USD;
  const tag = parsed.coinType && text.includes(parsed.coinType) && isValidStructTag(parsed.coinType)
    ? normalizeStructTag(parsed.coinType) : null;
  const ticker = TICKER.exec(parsed.ticker?.trim() ?? "")?.[1];
  const found: ResolveResult | null = tag ? { kind: "token", coinType: tag, amountUsd }
    : ticker ? pick(await market.search(ticker), amountUsd) : null;

  if (parsed.kind === "token") return found ?? { kind: "unclear" };
  // Несколько похожих монет — выбирает человек (SPEC §4); обещания поста едут вместе с выбором.
  if (found?.kind === "choose" && found.options.length) {
    return { ...found, claims: parsed.claims, truncated: parsed.truncated };
  }
  const coinType = found?.kind === "token" ? found.coinType : null;
  return { kind: "post", coinType, amountUsd, claims: parsed.claims, truncated: parsed.truncated };
}

export async function resolveInput(input: string, deps: ResolveDeps): Promise<ResolveResult> {
  const text = input.trim();
  if (X_LINK.test(text)) return { kind: "paste_text" };

  const coin = COIN_TYPE.exec(text);
  if (coin && isValidStructTag(coin[1]!)) {
    return { kind: "token", coinType: normalizeStructTag(coin[1]!), amountUsd: parseAmount(coin[2]) };
  }
  if (ADDRESS.test(text)) return resolveAddress(normalizeSuiAddress(text), deps);
  if (DIGEST.test(text)) return { kind: "trade", digest: text };

  const ticker = TICKER.exec(text);
  if (ticker) return pick(await deps.market.search(ticker[1]!), parseAmount(ticker[2]));

  return resolveText(text, deps);
}
