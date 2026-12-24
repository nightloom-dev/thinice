// GET /api/wallet?address= (contracts/api.md) без клиентов сети: их передаёт route.ts, в тестах — поддельные.
import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";
import { cached, peek, type Store } from "../../../lib/cache.ts";
import { entryTiming } from "../../../lib/liquidity.ts";
import { STALE_TTL_SEC, WALLET_CACHE_TTL_SEC, WALLET_PARTIAL_CACHE_TTL_SEC } from "../../../lib/thresholds.ts";
import { readWallet } from "../../../lib/wallet.ts";
import type { MarketData, Quoter } from "../../../src/contracts/market.ts";
import type { SuiReader } from "../../../src/contracts/sui.ts";
import type { WalletReport } from "../../../src/contracts/wallet.ts";

export const schema = z.object({
  address: z.string().refine(isValidSuiAddress, "Expected a Sui address")
    .transform((address) => normalizeSuiAddress(address)),
});

// Неполный отчёт (источник цен ответил не на всё) не занимает кэш на полный срок.
const ttlOf = (r: WalletReport) =>
  r.unpriced.length > 0 || r.thinIceNotMeasured > 0 || r.pricesMissing > 0 || r.trades?.some((t) => !t.checked)
    ? WALLET_PARTIAL_CACHE_TTL_SEC
    : WALLET_CACHE_TTL_SEC;

// Чего в `r` не хватает против прошлых позиций. Постоянные причины дают те же числа при каждом пересчёте и сравнению
// не мешают; новая монета без цены (airdrop, обмена нет) — не отказ источника.
const gaps = (r: WalletReport, positions: WalletReport["positions"]) => {
  const lost = new Set(r.unpriced.map((c) => c.coinType));
  return [positions.filter((p) => lost.has(p.coinType)).length, r.pricesMissing,
    r.trades?.filter((t) => !t.checked).length ?? 0];
};

/**
 * Частичный отказ источника не бросает исключения: пересчёт, который только хуже прошлого отчёта по тому же
 * кошельку, его не затирает. Прошлый остаётся со своим stamp и не дольше срока просроченного ответа.
 */
function fuller(fresh: WalletReport, old: WalletReport | null): WalletReport {
  if (!old || Date.now() - Date.parse(old.stamp.at) >= STALE_TTL_SEC * 1000) return fresh;
  const before = gaps(old, old.positions);
  const after = gaps(fresh, old.positions);
  if (after.some((n, i) => n < before[i]!) || !after.some((n, i) => n > before[i]!)) return fresh;
  // Монета без цены лежит в unpriced, а не пропадает: нет прошлой позиции или есть новая — кошелёк изменился.
  // Мелочь дешевле порога в отчёт не входит, поэтому списки unpriced целиком не сравниваем.
  const coin = (c: { coinType: string; amount: string }) => `${c.coinType} ${c.amount}`;
  const held = (r: WalletReport) => new Set([...r.positions, ...r.unpriced].map(coin));
  const [oldHeld, freshHeld] = [held(old), held(fresh)];
  const trades = (r: WalletReport) => (r.trades ?? []).map((t) => t.digest).join();
  const known = new Set(old.diagnoses.map((d) => `${d.kind} ${d.digest}`));
  const same = old.positions.every((p) => freshHeld.has(coin(p))) && fresh.positions.every((p) => oldHeld.has(coin(p))) &&
    trades(old) === trades(fresh) && fresh.diagnoses.every((d) => known.has(`${d.kind} ${d.digest}`));
  return same ? old : fresh;
}

export const walletHandler = (deps: { sui: SuiReader; quoter: Quoter; market: MarketData }) =>
  async ({ address }: z.output<typeof schema>, { store }: { store: Store }) =>
    (await cached(store, "wallet", address, WALLET_CACHE_TTL_SEC,
      async () => fuller(await readWallet({ ...deps, entryTiming }, address),
        await peek<WalletReport>(store, "wallet", address)), ttlOf)).value;
