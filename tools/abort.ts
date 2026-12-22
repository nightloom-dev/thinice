// `node --env-file=.env tools/abort.ts --sender 0x… [--ok] [--usd 1] [--coin <тип>]`: байты для `sui` CLI (SPEC §7.4).
import { parseArgs } from 'node:util';
import { AggregatorClient, Env } from '@cetusprotocol/aggregator-sdk';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { isValidSuiAddress } from '@mysten/sui/utils';
import { createQuoter } from '../lib/market.ts';
import { createSuiReader } from '../lib/sui.ts';
import { DEFAULT_USD, prepare, report } from './abort-tx.ts';
import { LOFI } from './lofi.ts';

const { values } = parseArgs({
  options: {
    sender: { type: 'string' },
    coin: { type: 'string', default: LOFI.type },
    usd: { type: 'string', default: String(DEFAULT_USD) },
    ok: { type: 'boolean', default: false },
  },
});
const guardPackageId = process.env.NEXT_PUBLIC_GUARD_PACKAGE_ID;

try {
  if (!values.sender || !isValidSuiAddress(values.sender)) throw new Error('Нужен --sender <адрес> (sui client active-address)');
  if (!guardPackageId) throw new Error('Нужен NEXT_PUBLIC_GUARD_PACKAGE_ID');
  const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io:443' });
  const signer = `0x${'0'.repeat(64)}`;
  const prepared = await prepare(
    {
      client,
      guardPackageId,
      sui: createSuiReader({ url: process.env.SUI_GRAPHQL_URL || 'https://graphql.mainnet.sui.io/graphql' }),
      // guard проверяет комиссию только у Cetus (A-4): маршрут ищем среди его пулов.
      quoter: createQuoter({ client, signer, providers: ['CETUS'] }),
      aggregator: new AggregatorClient({ client, signer, env: Env.Mainnet }),
    },
    { sender: values.sender, coinType: values.coin, amountUsd: Number(values.usd), ok: values.ok },
  );
  console.log(report(prepared));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
