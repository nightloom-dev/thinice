'use client';
import { createDAppKit, useCurrentAccount, useWalletConnection, useWallets } from '@mysten/dapp-kit-react';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fromBase64 } from '@mysten/sui/utils';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { SwapInput } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { WALLET_KEY } from '../known-wallet';
import { Purse } from '../top-bar/purse';
import { useMove } from '../use-move';
import { useServed } from '../use-served';
import { build, frozenInput, heldLimit, signAndSend, type Signer, type SwapState } from './send';
import {
  chosenPlan, dontBuy, quotable, SwapPlan, SwapStep, WalletList, type Limits, type PlanId, type PlanProps, type Token,
} from './view';

const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: 'https://fullnode.mainnet.sui.io:443' });
const dAppKit = createDAppKit({ networks: ['mainnet'], createClient: () => client, storageKey: WALLET_KEY });
// Listening is what starts restoring the last connection: before the first look at the page, not after it.
if (typeof window !== 'undefined') {
  dAppKit.stores.$connection.subscribe(({ isDisconnected }) => { document.documentElement.classList.toggle('has-wallet', !isDisconnected); });
}

const signer: Signer = {
  sign: (transaction) => dAppKit.signTransaction({ transaction }),
  async execute(bytes, signature) {
    const result = await client.core.executeTransaction({
      transaction: fromBase64(bytes), signatures: [signature], include: { balanceChanges: true },
    });
    const done = result.$kind === 'Transaction' ? result.Transaction : result.FailedTransaction;
    return done.status.success
      ? { digest: done.digest, error: null, changes: done.balanceChanges }
      : { digest: done.digest, error: done.status.error.message, held: heldLimit(done.status.error) };
  },
};

/** served: only `.has-wallet` knows. waiting: the browser is still restoring the last connection, too early to say there is no wallet. */
export function useAccount(): { account?: string; waiting: boolean; served: boolean } {
  const { account, isReconnecting } = useWalletConnection({ dAppKit });
  const served = useServed();
  return served ? { waiting: false, served } : { account: account?.address, waiting: isReconnecting, served };
}

export function Connect() {
  const wallets = useWallets({ dAppKit });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <>
      <Button variant="primary" aria-expanded={open} onClick={() => setOpen(!open)}>Connect wallet</Button>
      {open && (
        <WalletList
          names={wallets.map((wallet) => wallet.name)}
          error={error}
          onPick={(index) => {
            setError(undefined);
            dAppKit.connectWallet({ wallet: wallets[index]! }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
          }}
        />
      )}
    </>
  );
}

export function useAddress(): string | undefined {
  const account = useCurrentAccount({ dAppKit });
  return useServed() ? undefined : account?.address;
}

export const WalletMenu = () => <Purse address={useAddress()} connect={<Connect />} onDisconnect={() => void dAppKit.disconnectWallet()} />;

interface SwapBlockProps {
  input: SwapInput; token: Token; pending: boolean;
  onFreeze: (input: SwapInput | null, done?: boolean) => void;
  onBought?: (amountUsd: number, got?: string) => void;          // got: raw amount as the network reports it
  after?: ReactNode;
}

// Keyed by the swap input: another address or amount starts with a new quote.
function Swap({ input, token, pending, after, onFreeze, onBought }: SwapBlockProps) {
  const [state, setState] = useState<SwapState>({ status: 'building' });
  const [first] = useState(input);
  const requote = useCallback(() => {
    setState({ status: 'building' });
    void build(first).then(setState);
  }, [first]);
  useEffect(requote, [requote]);

  const update = (next: SwapState) => {
    onFreeze(frozenInput(next, first), ['sending', 'sent', 'failed', 'unknown'].includes(next.status));
    setState(next);
    if (next.status === 'sent') onBought?.(first.amountUsd, next.got);
  };

  async function sign() {
    if (state.status !== 'ready') return;
    const { quote } = state;
    update({ status: 'signing', quote });
    update(await signAndSend(quote, first, signer, undefined, () => update({ status: 'sending', quote })));
  }

  // If the input has changed since, the block mounts again.
  const retry = () => {
    onFreeze(null);
    requote();
  };

  return (
    <SwapStep state={state} token={token} amountUsd={first.amountUsd} pending={pending} after={after}
      limits={{ slippagePct: first.slippagePct!, maxPoolFeePct: first.maxPoolFeePct! }}
      onSign={() => void sign()} onRetry={retry} />
  );
}

export function FixTrade({ token, limits, onLimits, onRecheck, onBought, after, ...plan }: PlanProps & Pick<SwapBlockProps, 'onBought' | 'after'> & {
  token: Token; limits: Limits; onLimits: (limits: Limits) => void;
}) {
  const { amountUsd, blocked } = plan;
  const account = useCurrentAccount({ dAppKit });
  const [frozen, setFrozen] = useState<SwapInput | null>(null);
  const [done, setDone] = useState(false);
  const [choice, setChoice] = useState<PlanId>();
  const [anyway, setAnyway] = useState(false);
  const [settled, setSettled] = useState(limits);
  const move = useMove(onLimits, setSettled);
  const curve = quotable(plan);
  const quoted = curve && !dontBuy(curve, blocked, anyway) ? curve : null;
  const swapUsd = quoted ? chosenPlan(quoted, amountUsd, choice)?.usd : undefined;
  const next: SwapInput | null = account && quoted && swapUsd !== undefined
    ? {
        sender: account.address, coinType: quoted.coinType, amountUsd: swapUsd,
        ...settled,
      }
    : null;
  // The age of the check doesn't affect a started trade: the digest is there.
  const old = plan.old && !frozen;
  const input = frozen ?? (old ? null : next);
  return (
    <SwapPlan {...plan} old={old} token={token} choice={choice} onChoose={setChoice} anyway={anyway} onAnyway={setAnyway}
      locked={frozen !== null} done={done} limits={limits} onLimits={move}>
      {quoted && !frozen && (old ? <Button variant="primary" onClick={onRecheck}>Check again</Button> : !account && <Connect />)}
      {input && (
        <Swap
          key={Object.values(input).join()}
          token={token}
          input={input}
          // The screen shows the new limits while the quote still has the old ones: don't sign it.
          pending={limits !== settled}
          after={after}
          onBought={onBought}
          onFreeze={(held, shown = false) => {
            setFrozen(held);
            setDone(shown);
          }}
        />
      )}
    </SwapPlan>
  );
}
