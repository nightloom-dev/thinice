// «Buying LOFI for $2,000»: сумма правится на месте и связана с ползунком (DESIGN.md «Фраза»).
// Слово «Buying» переключает на «Holding 12,000 LOFI»: сумма — в монетах на руках.
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Badge, usd } from '../ui';

interface Props {
  coinType: string;
  symbol: string;
  amountUsd: number;
  sellable?: boolean;                        // нет — не проверено
  onMove: (amountUsd: number) => void;
  tokens?: number;                           // есть — режим «Holding»
  onTokens: (tokens: number) => void;
  onMode?: () => void;                       // нет — переключать нечем: цен или decimals нет
  children?: ReactNode;                      // кнопки справа от значка
}

export function Phrase({ coinType, symbol, amountUsd, sellable, onMove, tokens, onTokens, onMode, children }: Props) {
  const [empty, setEmpty] = useState(false); // сумму стёрли и ещё не набрали
  const shown = empty ? '$' : usd(amountUsd);
  const [draft, setDraft] = useState<string>(); // набранные монеты: «1.» не должно схлопнуться в «1»
  const held = draft ?? tokens?.toLocaleString('en-US', { maximumFractionDigits: tokens >= 1000 ? 2 : 6 });
  const word = tokens === undefined ? 'Buying' : 'Holding';
  const mode = onMode
    ? <button type="button" className="pick mode" aria-label={`Mode: ${word}`} title={tokens === undefined ? 'I already hold it' : 'I want to buy it'} onClick={onMode}>{word}</button>
    : word;
  const ticker = <Link className="pick" href="/" title="Check another token">{symbol}</Link>;
  return (
    <div className="say">
      <div>
        <h1>
          {mode}{' '}
          {tokens === undefined ? <>
            {ticker} for{' '}
            <span className="pick sum">
              <b aria-hidden="true">{shown}</b>
              <input inputMode="numeric" aria-label="Amount in dollars" value={shown} maxLength={12} onBlur={() => setEmpty(false)}
                onChange={(event) => {
                  const amount = Number(event.target.value.replace(/\D/g, ''));
                  setEmpty(amount === 0);
                  if (amount > 0) onMove(amount);
                }} />
            </span>
          </> : <>
            <span className="pick sum">
              <b aria-hidden="true">{held}</b>
              <input inputMode="decimal" aria-label="Amount in tokens" value={held} maxLength={24} onBlur={() => setDraft(undefined)}
                onChange={(event) => {
                  setDraft(event.target.value);
                  const count = Number(event.target.value.replace(/[^\d.]/g, ''));
                  if (count > 0) onTokens(count);
                }} />
            </span>{' '}
            {ticker}
          </>}
        </h1>
        <code>{coinType}</code>
      </div>
      <div className="side">
        {sellable === undefined ? <Badge kind="unknown" word="Not checked" />
          : sellable ? <Badge kind="ok" word="Can be sold" /> : <Badge kind="danger" word="Can’t be sold" />}
        {children}
      </div>
    </div>
  );
}
