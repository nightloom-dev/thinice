'use client';
// Экран кошелька (SPEC §11.1, §11.2). Нет ни report, ни error — идёт загрузка.
import { useEffect, useState } from 'react';
import type { ApiError, Diagnosis, Position, WalletReport } from '../../src/contracts';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { Badge, Card, Notice, Skeleton, usd } from '../ui';

export const DIAGNOSES: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Thin ice',
  fomo: 'FOMO',
  tilt: 'Tilt',
  overpaid_pool: 'Overpaid pool',
};

const NOTES: Record<NonNullable<Position['note']>, 'danger' | 'warn'> = {
  'no exit market': 'danger',
  'This wallet is the market': 'warn',
};

type Answer = { report?: WalletReport; error?: ApiError['error'] };

export async function loadWallet(address: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<WalletReport>(`/api/wallet?address=${encodeURIComponent(address)}`, undefined, request);
  return data ? { report: data } : { error };
}

function Total({ name, value }: { name: string; value: number }) {
  return (
    <div role="group" aria-label={name}>
      <span>{name}</span>
      <strong>{usd(value)}</strong>
    </div>
  );
}

/** Список диагнозов: тот же на экране разбора сделки. */
export function DiagnosisList({ diagnoses }: { diagnoses: Diagnosis[] }) {
  return (
    <ul className="list">
      {diagnoses.map((diagnosis) => (
        <li key={`${diagnosis.digest}:${diagnosis.kind}`}>
          <h3>{DIAGNOSES[diagnosis.kind]} · {diagnosis.symbol}</h3>
          <p>Cost: {diagnosis.costUsd === null ? 'not counted, it depends on later sales' : usd(diagnosis.costUsd)}{diagnosis.estimate && ' (estimate)'}</p>
          <p>
            {diagnosis.at.slice(0, 10)} ·{' '}
            <a href={`https://suiscan.xyz/mainnet/tx/${encodeURIComponent(diagnosis.digest)}`} target="_blank" rel="noreferrer">
              View transaction
            </a>
          </p>
        </li>
      ))}
    </ul>
  );
}

export function Wallet({ report, error }: Answer) {
  if (error) {
    return (
      <Card title="Totals">
        <Notice kind={UNKNOWN.includes(error.code) ? 'unknown' : 'error'} reason={error.message} />
      </Card>
    );
  }
  if (!report) return <Card title="Totals"><Skeleton label="wallet" /></Card>;

  const { paperUsd, handUsd, positions, unpriced, diagnoses, mistakesUsd, thinIceNotMeasured, pricesMissing, stamp } = report;
  return (
    <>
      <Card title="Totals" stamp={stamp}>
        <div className="totals">
          <Total name="On paper" value={paperUsd} />
          <Total name="In hand" value={handUsd} />
        </div>
        <p>In hand assumes each coin is sold on its own. LP positions, staking and lending are not counted.</p>
      </Card>

      <Card title="Positions" stamp={stamp}>
        {positions.length === 0 ? (
          <p>No positions worth more than $1 found.</p>
        ) : (
          <ul className="list">
            {positions.map((position) => (
              <li key={position.coinType}>
                <h3>{position.symbol}</h3>
                <code>{position.coinType}</code>
                <p>On paper {usd(position.paperUsd)} · In hand {usd(position.handUsd)}</p>
                {position.note && (
                  <p>
                    <Badge kind={NOTES[position.note]} /> {position.note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {unpriced.length > 0 && (
        <Card title="Coins not counted" stamp={stamp}>
          <p>No price or no exit quote right now. Not included in the totals.</p>
          <ul className="list">
            {unpriced.map((coin) => (
              <li key={coin.coinType}>
                <h3>{coin.symbol}</h3>
                <code>{coin.coinType}</code>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Mistakes" stamp={stamp}>
        {diagnoses.length === 0 ? (
          pricesMissing === 0 && <p>No mistakes found in the analysed trades.</p>
        ) : (
          <>
            <p>Total cost: {usd(mistakesUsd)}. A trade with several diagnoses counts once, at its highest cost.</p>
            <DiagnosisList diagnoses={diagnoses} />
          </>
        )}
        {pricesMissing > 0 && (
          <p>
            {pricesMissing} {pricesMissing === 1 ? 'trade was' : 'trades were'} only partly checked: price data was missing.{' '}
            {diagnoses.length === 0 ? 'There may be mistakes we did not see.' : 'The real total may be higher.'}
          </p>
        )}
        {thinIceNotMeasured > 0 && (
          <p>Thin ice: not measured for {thinIceNotMeasured} {thinIceNotMeasured === 1 ? 'trade' : 'trades'} outside Cetus pools.</p>
        )}
      </Card>
    </>
  );
}

export function WalletScreen({ address }: { address: string }) {
  const [answer, setAnswer] = useState<Answer>({});
  useEffect(() => {
    void loadWallet(address).then(setAnswer);
  }, [address]);
  return <Wallet {...answer} />;
}
