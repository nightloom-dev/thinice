'use client';
// «Buy plan»: план, кошелёк, подпись. Отправка — gRPC, адрес mainnet константой (A-14).
import { createDAppKit, useCurrentAccount, useWallets } from '@mysten/dapp-kit-react';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fromBase64 } from '@mysten/sui/utils';
import { useCallback, useEffect, useState } from 'react';
import type { SwapInput } from '../../src/contracts';
import { shortAddress } from '../ink/pen.ts';
import { useMove } from '../slider';
import { build, frozenInput, heldLimit, signAndSend, type Signer, type SwapState } from './send';
import {
  chosenPlan, SwapPlan, SwapStep, WalletList, type Limits, type PlanId, type PlanProps, type Token,
} from './view';

const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: 'https://fullnode.mainnet.sui.io:443' });
const dAppKit = createDAppKit({ networks: ['mainnet'], createClient: () => client });

const signer: Signer = {
  sign: (transaction) => dAppKit.signTransaction({ transaction }),
  async execute(bytes, signature) {
    const result = await client.core.executeTransaction({ transaction: fromBase64(bytes), signatures: [signature] });
    const done = result.$kind === 'Transaction' ? result.Transaction : result.FailedTransaction;
    return done.status.success
      ? { digest: done.digest, error: null }
      : { digest: done.digest, error: done.status.error.message, held: heldLimit(done.status.error) };
  },
};

function Connect({ primary = true, className = 'notice' }: { primary?: boolean; className?: string }) {
  const wallets = useWallets({ dAppKit });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <div className={className}>
      <button type="button" className={primary ? 'fill' : 'ghost'} aria-expanded={open} onClick={() => setOpen(!open)}>
        Connect wallet
      </button>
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
    </div>
  );
}

/** Кошелёк в верхней панели: тот же dAppKit, что у свопа. */
export function WalletButton() {
  const account = useCurrentAccount({ dAppKit });
  if (!account) return <Connect primary={false} className="connect" />;
  return <code title={account.address}>{shortAddress(account.address)}</code>;
}

interface SwapBlockProps {
  input: SwapInput; token: Token; pending: boolean; onFreeze: (input: SwapInput | null) => void;
}

// Монтируется с key из входа свопа: другой адрес или сумма — новая котировка с нуля.
function Swap({ input, token, pending, onFreeze }: SwapBlockProps) {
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

  return (
    <SwapStep state={state} token={token} amountUsd={first.amountUsd} pending={pending}
      limits={{ slippagePct: first.slippagePct!, maxPoolFeePct: first.maxPoolFeePct! }}
      onSign={() => void sign()} onRetry={retry} />
  );
}

export function FixTrade({ token, limits, onLimits, ...plan }: PlanProps & {
  token: Token; limits: Limits; onLimits: (limits: Limits) => void;
}) {
  const { curve, error, amountUsd } = plan;
  const account = useCurrentAccount({ dAppKit });
  const [frozen, setFrozen] = useState<SwapInput | null>(null);
  const [choice, setChoice] = useState<PlanId>();
  // В котировку пределы уходят после остановки ползунка, как сумма (AC-4).
  const [settled, setSettled] = useState(limits);
  const move = useMove(onLimits, setSettled);
  const quoted = error === undefined && curve && curve.buy.length > 0 && curve.sell.length > 0 ? curve : null;
  const swapUsd = quoted ? chosenPlan(quoted, amountUsd, choice)?.usd : undefined;
  const next: SwapInput | null = account && quoted && swapUsd !== undefined
    ? {
        sender: account.address, coinType: quoted.coinType, amountUsd: swapUsd,
        ...settled,
      }
    : null;
  const input = frozen ?? next;
  return (
    <SwapPlan {...plan} choice={choice} onChoose={setChoice} locked={frozen !== null}
      limits={limits} onLimits={move}>
      {!account && quoted && <Connect />}
      {input && (
        <Swap
          key={Object.values(input).join()}
          token={token}
          input={input}
          // Ползунок ещё не остановился: на экране уже новый предел, а котировка со старым — не подписываем.
          pending={limits !== settled}
          onFreeze={setFrozen}
        />
      )}
    </SwapPlan>
  );
}
