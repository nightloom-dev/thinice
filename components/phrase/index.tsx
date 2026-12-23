// «Buying LOFI for $2,000»: сумма правится на месте и связана с ползунком (DESIGN.md «Фраза»).
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Badge, usd } from '../ui';

interface Props {
  coinType: string;
  symbol: string;
  amountUsd: number;
  sellable?: boolean;                        // нет — не проверено
  onMove: (amountUsd: number) => void;
  children?: ReactNode;                      // кнопки справа от значка
}

export function Phrase({ coinType, symbol, amountUsd, sellable, onMove, children }: Props) {
  const [empty, setEmpty] = useState(false); // сумму стёрли и ещё не набрали
  const shown = empty ? '$' : usd(amountUsd);
  return (
    <div className="say">
      <div>
        <h1>
          Buying <Link className="pick" href="/" title="Check another token">{symbol}</Link> for{' '}
          <span className="pick sum">
            <b aria-hidden="true">{shown}</b>
            <input inputMode="numeric" aria-label="Amount in dollars" value={shown} maxLength={12} onBlur={() => setEmpty(false)}
              onChange={(event) => {
                const amount = Number(event.target.value.replace(/\D/g, ''));
                setEmpty(amount === 0);
                if (amount > 0) onMove(amount);
              }} />
          </span>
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
