// Портфель «на бумаге» и «на руки». SPEC §11.1; contracts/wallet.md.
import { normalizeStructTag } from '@mysten/sui/utils';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import type { Position, WalletReport } from '../../src/contracts/wallet.ts';
import { ADDRESS_BATCH, WALLET_IS_MARKET_PCT, WALLET_MAX_POSITIONS, WALLET_MIN_POSITION_USD } from '../thresholds.ts';

export type Portfolio = Pick<WalletReport, 'address' | 'paperUsd' | 'handUsd' | 'positions' | 'unpriced' | 'stamp'>;

// «На руки» считаем в USDC, как обе кривые (A-28).
export const USDC = { type: normalizeStructTag('0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'), decimals: 6 };

const BALANCES = `query ($owner: SuiAddress!, $after: String) {
  checkpoint { sequenceNumber timestamp }
  address(address: $owner) { balances(first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { coinType { repr } totalBalance }
  } }
}`;

interface Balances {
  checkpoint: { sequenceNumber: number; timestamp: string };
  address: { balances: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { coinType: { repr: string }; totalBalance: string }[];
  } } | null;
}

async function readBalances(sui: SuiReader, owner: string) {
  const coins: { coinType: string; amount: string }[] = [];
  let after: string | null = null;
  for (;;) {
    const data: Balances = await sui.query<Balances>(BALANCES, { owner, after });
    const page = data.address?.balances;
    for (const node of page?.nodes ?? []) {
      if (BigInt(node.totalBalance) > 0n) coins.push({ coinType: node.coinType.repr, amount: node.totalBalance });
    }
    if (!page?.pageInfo.hasNextPage) return { coins, checkpoint: data.checkpoint };
    after = page.pageInfo.endCursor;
  }
}

export async function readPortfolio(
  { sui, quoter, market }: { sui: SuiReader; quoter: Quoter; market: MarketData },
  address: string,
): Promise<Portfolio> {
  const { coins, checkpoint } = await readBalances(sui, address);
  // ponytail: цены спрашиваем по всем монетам, включая спам; на кошельке с сотнями монет упрёмся в лимит GeckoTerminal.
  const [metadata, prices] = await Promise.all([
    sui.batch<(typeof coins)[number], { symbol: string | null; decimals: number | null }>(
      coins,
      (c) => `coinMetadata(coinType: ${JSON.stringify(c.coinType)}) { symbol decimals }`,
      // Размер пачки тот же, что у адресов: длинные типы монет не должны раздуть запрос сверх лимита ноды.
      ADDRESS_BATCH,
    ),
    market.priceUsd(coins.map((c) => c.coinType)),
  ]);

  const unpriced: Portfolio['unpriced'] = [];
  const priced = coins.flatMap((coin, i) => {
    const symbol = metadata[i]?.symbol ?? coin.coinType.split('<')[0]!.split('::').at(-1)!;
    const decimals = metadata[i]?.decimals;
    const price = prices[coin.coinType];
    if (decimals == null || price == null) {
      unpriced.push({ ...coin, symbol });
      return [];
    }
    return [{ ...coin, symbol, paperUsd: (Number(coin.amount) / 10 ** decimals) * price }];
  });
  const top = priced
    .filter((c) => c.paperUsd > WALLET_MIN_POSITION_USD)
    .sort((a, b) => b.paperUsd - a.paperUsd)
    .slice(0, WALLET_MAX_POSITIONS);

  // Одна котировка на монету; сколько их идёт разом, ограничивает Quoter.
  let answered = 0;
  const failures: unknown[] = [];
  const sold = await Promise.all(
    top.map(async (position): Promise<Position | null> => {
      const { coinType, amount, symbol, paperUsd } = position;
      let out: bigint | undefined;
      if (normalizeStructTag(coinType) === USDC.type) out = BigInt(amount);
      else {
        try {
          out = (await quoter.quote(coinType, USDC.type, BigInt(amount)))?.amountOut;
          answered++;
        } catch (error) {
          failures.push(error);
          // Сбой API — не «нет маршрута»: сколько выйдет на руки, мы не знаем.
          unpriced.push({ coinType, symbol, amount });
          return null;
        }
      }
      if (out === undefined) return { ...position, handUsd: 0, note: 'no exit market' };
      const handUsd = Number(out) / 10 ** USDC.decimals;
      // Движение цены — насколько выручка меньше стоимости на бумаге.
      const isMarket = (1 - handUsd / paperUsd) * 100 > WALLET_IS_MARKET_PCT;
      return { ...position, handUsd, note: isMarket ? 'This wallet is the market' : null };
    }),
  );
  // Не ответила ни одна котировка — это отказ Cetus, а не отчёт: api отдаст старый кэш (SPEC §13).
  // USDC идёт без котировки и ответом не считается.
  if (failures.length > 0 && answered === 0) throw failures[0];
  const positions = sold.filter((p) => p !== null);

  return {
    address,
    paperUsd: positions.reduce((sum, p) => sum + p.paperUsd, 0),
    handUsd: positions.reduce((sum, p) => sum + p.handUsd, 0),
    positions,
    unpriced,
    stamp: {
      source: 'Sui GraphQL, GeckoTerminal, Cetus Aggregator',
      at: checkpoint.timestamp,
      checkpoint: checkpoint.sequenceNumber,
    },
  };
}
