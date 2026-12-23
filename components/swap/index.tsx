'use client';
// «Fix this trade»: план, кошелёк, подпись. Отправка — gRPC, адрес mainnet константой (A-14).
import { createDAppKit, useCurrentAccount, useWallets } from '@mysten/dapp-kit-react';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fromBase64 } from '@mysten/sui/utils';
import { useCallback, useEffect, useState } from 'react';
import type { SwapInput } from '../../src/contracts';
import { MAX_POOL_FEE_PCT, SLIPPAGE_PCT } from '../../lib/thresholds';
import { Button, Notice } from '../ui';
import { build, frozenInput, signAndSend, type Signer, type SwapState } from './send';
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

function Connect({ primary = true, className = 'notice' }: { primary?: boolean; className?: string }) {
  const wallets = useWallets({ dAppKit });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <div className={className}>
      <Button primary={primary} aria-expanded={open} onClick={() => setOpen(!open)}>Connect wallet</Button>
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

/** Кошелёк в верхней панели: тот же dAppKit, что у свопа. */
export function WalletButton() {
  const account = useCurrentAccount({ dAppKit });
  if (!account) return <Connect primary={false} className="connect" />;
  return <code title={account.address}>{`${account.address.slice(0, 6)}…${account.address.slice(-4)}`}</code>;
}

interface SwapBlockProps { input: SwapInput; token: Token; onFreeze: (input: SwapInput | null) => void }

// Монтируется с key из входа свопа: другой адрес или сумма — новая котировка с нуля.
function Swap({ input, token, onFreeze }: SwapBlockProps) {
  const [state, setState] = useState<SwapState>({ status: 'building' });
  const [first] = useState(input);
  const requote = useCallback(() => {
    setState({ status: 'building' });
    void build(first).then(setState);
  }, [first]);
  useEffect(requote, [requote]);

  const update = (next: SwapState) => {
    onFreeze(frozenInput(next, first));
    setState(next);
  };

  async function sign() {
    if (state.status !== 'ready') return;
    update({ status: 'signing', quote: state.quote });
    update(await signAndSend(state.quote, first, signer));
  }

  // Только по кнопке: снимает заморозку; если вход уже другой, блок смонтируется заново.
  const retry = () => {
    onFreeze(null);
    requote();
  };

  return <SwapStep state={state} token={token} amountUsd={first.amountUsd} onSign={() => void sign()} onRetry={retry} />;
}

export function FixTrade({ curve, error, errorKind, amountUsd, token }: PlanProps & { token: Token }) {
  const account = useCurrentAccount({ dAppKit });
  const [frozen, setFrozen] = useState<SwapInput | null>(null);
  const quoted = error === undefined && curve && curve.buy.length > 0 && curve.sell.length > 0 ? curve : null;
  const swapUsd = quoted && swapAmountUsd(quoted, amountUsd);
  const next: SwapInput | null = account && quoted && swapUsd !== null
    ? {
        sender: account.address, coinType: quoted.coinType, amountUsd: swapUsd,
        slippagePct: SLIPPAGE_PCT, maxPoolFeePct: MAX_POOL_FEE_PCT,
      }
    : null;
  const input = frozen ?? next;
  return (
    <SwapPlan curve={curve} error={error} errorKind={errorKind} amountUsd={amountUsd}>
      {!account && quoted && <Connect />}
      {input && (
        <Swap
          key={`${input.sender}:${input.coinType}:${input.amountUsd}`}
          token={token}
          input={input}
          onFreeze={setFrozen}
        />
      )}
    </SwapPlan>
  );
}
