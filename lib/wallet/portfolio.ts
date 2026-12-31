import { normalizeStructTag } from '@mysten/sui/utils';
import type { MarketData, Quoter } from '../../src/contracts/market.ts';
import { USDC } from '../../src/contracts/network.ts';
import type { SuiReader } from '../../src/contracts/sui.ts';
import type { PaperPosition, Position, WalletHand, WalletPart } from '../../src/contracts/wallet.ts';
import { METADATA_BATCH, WALLET_IS_MARKET_PCT, WALLET_MAX_POSITIONS, WALLET_MIN_POSITION_USD } from '../thresholds.ts';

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

/** say: the coins on paper, then each one that has got its quote. */
export async function readPortfolio(
  { sui, quoter, market }: { sui: SuiReader; quoter: Quoter; market: MarketData },
  address: string,
  say: (part: WalletPart) => void = () => {},
): Promise<WalletHand> {
  const { coins, checkpoint } = await readBalances(sui, address);
  // Spam included: a wallet with hundreds of coins will hit GeckoTerminal's limit.
  const [metadata, prices] = await Promise.all([
    sui.batch<(typeof coins)[number], { symbol: string | null; decimals: number | null }>(
      coins,
      (c) => `coinMetadata(coinType: ${JSON.stringify(c.coinType)}) { symbol decimals }`,
      METADATA_BATCH,
    ),
    market.priceUsd(coins.map((c) => c.coinType)),
  ]);

  const unpriced: WalletHand['unpriced'] = [];
  const priced = coins.flatMap((coin, i) => {
    const symbol = metadata[i]?.symbol ?? coin.coinType.split('<')[0]!.split('::').at(-1)!;
    const decimals = metadata[i]?.decimals;
    const price = prices[coin.coinType]?.usd;
    if (decimals == null || price == null) {
      unpriced.push({ ...coin, symbol });
      return [];
    }
    const volume24hUsd = prices[coin.coinType]!.volume24hUsd;
    return [{ ...coin, symbol, volume24hUsd, paperUsd: (Number(coin.amount) / 10 ** decimals) * price }];
  });
  const top = priced
    .filter((c) => c.paperUsd > WALLET_MIN_POSITION_USD)
    .sort((a, b) => b.paperUsd - a.paperUsd)
    .slice(0, WALLET_MAX_POSITIONS);

  // Only for the positions in the report: supply costs the node two reads per coin. Without it the report is still
  // correct. It comes before the first quote, so the coins are not told without it.
  const without = [...unpriced];
  const onPaper = sui
    .batch<(typeof top)[number], { supply: string | null }>(
      top,
      (c) => `coinMetadata(coinType: ${JSON.stringify(c.coinType)}) { supply }`,
      METADATA_BATCH,
    )
    .catch(() => [])
    .then((issued) => {
      const coins = top.map((coin, i): PaperPosition => {
        const supply = Number(issued[i]?.supply ?? 0);
        return { ...coin, supplyPct: supply > 0 ? (Number(coin.amount) / supply) * 100 : null };
      });
      say({ coins, unpriced: without });
      return coins;
    });

  let answered = 0;
  const failures: unknown[] = [];
  const sold = await Promise.all(
    top.map(async ({ coinType, amount, symbol, paperUsd }, i): Promise<Position | null> => {
      let out: bigint | undefined;
      if (normalizeStructTag(coinType) === USDC.type) out = BigInt(amount);
      else {
        try {
          out = (await quoter.quote(coinType, USDC.type, BigInt(amount)))?.amountOut;
          answered++;
        } catch (error) {
          failures.push(error);
          // A failure is not "no route": what it can be sold for is unknown.
          unpriced.push({ coinType, symbol, amount });
          return null;
        }
      }
      const handUsd = Number(out ?? 0) / 10 ** USDC.decimals;
      const isMarket = (1 - handUsd / paperUsd) * 100 > WALLET_IS_MARKET_PCT;
      const position: Position = {
        ...(await onPaper)[i]!, handUsd,
        note: out === undefined ? 'no exit market' : isMarket ? 'This wallet is the market' : null,
      };
      say({ position });
      return position;
    }),
  );
  // Not a single quote was answered: Cetus is down, and the API will serve the old cache.
  if (failures.length > 0 && answered === 0) throw failures[0];
  await onPaper;   // without a single position nobody has waited for it
  const positions = sold.flatMap((position) => position ?? []);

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
