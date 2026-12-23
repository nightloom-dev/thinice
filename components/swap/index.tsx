'use client';
// Панель «Order»: план, кошелёк, подпись. Отправка — gRPC, адрес mainnet константой (A-14).
import { createDAppKit, useCurrentAccount, useWalletConnection, useWallets } from '@mysten/dapp-kit-react';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fromBase64 } from '@mysten/sui/utils';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { SwapInput } from '../../src/contracts';
import { Button } from '../ink/forms.tsx';
import { shortAddress } from '../ink/pen.ts';
import { useMove } from '../use-move';
import { build, frozenInput, heldLimit, signAndSend, type Signer, type SwapState } from './send';
import {
  chosenPlan, dontBuy, quotable, SwapPlan, SwapStep, WalletList, type Limits, type PlanId, type PlanProps, type Token,
} from './view';

const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: 'https://fullnode.mainnet.sui.io:443' });
const dAppKit = createDAppKit({ networks: ['mainnet'], createClient: () => client });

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

/** Подключённый кошелёк. `waiting` — браузер ещё возвращает прошлое подключение: «кошелька нет» говорить рано. */
export function useAccount(): { account?: string; waiting: boolean } {
  const { account, isReconnecting } = useWalletConnection({ dAppKit });
  return { account: account?.address, waiting: isReconnecting };
}

/** `top` — в верхней панели страницы; без него — главная кнопка: «Order», страница кошелька. */
export function Connect({ top }: { top?: boolean }) {
  const wallets = useWallets({ dAppKit });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const button = { 'aria-expanded': open, onClick: () => setOpen(!open), children: 'Connect wallet' };
  const list = open && (
    <WalletList
      names={wallets.map((wallet) => wallet.name)}
      error={error}
      onPick={(index) => {
        setError(undefined);
        dAppKit.connectWallet({ wallet: wallets[index]! }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      }}
    />
  );
  return top
    ? <div className="connect"><Button size="sm" {...button} />{list}</div>
    : <><Button variant="primary" {...button} />{list}</>;
}

/** Адрес подключённого кошелька: по нему экран говорит «Your wallet» или «This wallet». */
export const useAddress = () => useCurrentAccount({ dAppKit })?.address;

/** Кошелёк в верхней панели: тот же dAppKit, что у свопа. */
export function WalletButton() {
  const address = useAddress();
  if (!address) return <Connect top />;
  return <code title={address}>{shortAddress(address)}</code>;
}

interface SwapBlockProps {
  input: SwapInput; token: Token; pending: boolean;
  onFreeze: (input: SwapInput | null, done?: boolean) => void;   // done — ушло в сеть или показан итог
  onBought?: (amountUsd: number, got?: string) => void;          // покупка прошла; got — монет пришло, как их отдаёт сеть
  after?: ReactNode;
}

// Монтируется с key из входа свопа: другой адрес или сумма — новая котировка с нуля.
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

  // Только по кнопке: снимает заморозку; если вход уже другой, блок смонтируется заново.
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
  // В котировку пределы уходят после паузы в нажатиях, как сумма (AC-4).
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
  // Начатую сделку и её итог возраст проверки не трогает: в них digest.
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
          // Пределы ещё меняют: на экране уже новый предел, а котировка со старым — не подписываем.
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
