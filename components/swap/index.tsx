'use client';
// «Fix this trade»: план, кошелёк, подпись. Отправка — gRPC, адрес mainnet константой (A-14).
import { createDAppKit, useCurrentAccount, useWallets } from '@mysten/dapp-kit-react';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fromBase64 } from '@mysten/sui/utils';
import { useCallback, useEffect, useState } from 'react';
import type { SwapInput } from '../../src/contracts';
import { MAX_POOL_FEE_PCT, SLIPPAGE_PCT } from '../../lib/thresholds';
import { Button, Notice } from '../ui';
import { build, signAndSend, type Signer, type SwapState } from './send';
import { swapAmountUsd, SwapPlan, SwapStep, type PlanProps, type Token } from './view';

const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: 'https://fullnode.mainnet.sui.io:443' });
const dAppKit = createDAppKit({ networks: ['mainnet'], createClient: () => client });

const signer: Signer = {
  sign: (transaction) => dAppKit.signTransaction({ transaction }),
  async execute(bytes, signature) {
    const result = await client.core.executeTransaction({ transaction: fromBase64(bytes), signatures: [signature] });
    const done = result.$kind === 'Transaction' ? result.Transaction : result.FailedTransaction;
    return { digest: done.digest, error: done.status.success ? null : done.status.error.message };
  },
};

function Connect() {
  const wallets = useWallets({ dAppKit });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <div className="notice">
      <Button primary aria-expanded={open} onClick={() => setOpen(!open)}>Connect wallet</Button>
      {open && (
        <div className="examples">
          {wallets.map((wallet) => (
            <Button key={wallet.name} onClick={() => {
              setError(undefined);
              dAppKit.connectWallet({ wallet }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
            }}>
              {wallet.name}
            </Button>
          ))}
          {wallets.length === 0 && <p>No Sui wallet found in this browser.</p>}
        </div>
      )}
      {error && <Notice kind="error" reason={error} />}
    </div>
  );
}

// Монтируется с key из входа свопа: другой адрес или сумма — новая котировка с нуля.
function Swap({ input, token }: { input: SwapInput; token: Token }) {
  const [state, setState] = useState<SwapState>({ status: 'building' });
  const [first] = useState(input);
  const requote = useCallback(() => {
    setState({ status: 'building' });
    void build(first).then(setState);
  }, [first]);
  useEffect(requote, [requote]);

  async function sign() {
    if (state.status !== 'ready') return;
    setState({ status: 'signing', quote: state.quote });
    setState(await signAndSend(state.quote, first, signer));
  }

  return <SwapStep state={state} token={token} amountUsd={first.amountUsd} onSign={() => void sign()} onRetry={requote} />;
}

export function FixTrade({ curve, error, amountUsd, token }: PlanProps & { token: Token }) {
  const account = useCurrentAccount({ dAppKit });
  const swapUsd = curve && curve.buy.length > 0 && curve.sell.length > 0 ? swapAmountUsd(curve, amountUsd) : null;
  return (
    <SwapPlan curve={curve} error={error} amountUsd={amountUsd}>
      {!account && <Connect />}
      {account && curve && swapUsd !== null && (
        <Swap
          key={`${account.address}:${curve.coinType}:${swapUsd}`}
          token={token}
          input={{
            sender: account.address, coinType: curve.coinType, amountUsd: swapUsd,
            slippagePct: SLIPPAGE_PCT, maxPoolFeePct: MAX_POOL_FEE_PCT,
          }}
        />
      )}
    </SwapPlan>
  );
}
