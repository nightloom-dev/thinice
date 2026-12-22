'use client';
// Разбор одной сделки (SPEC §11.4). Нет ни report, ни error — идёт загрузка.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ApiError, TradeReport } from '../../src/contracts';
import { load } from '../load';
import { UNKNOWN } from '../smart-input';
import { Card, Notice, Skeleton, usd, utc } from '../ui';
import { DIAGNOSES, DiagnosisList } from '../wallet';

type Answer = { report?: TradeReport; error?: ApiError['error'] };

export async function loadTrade(digest: string, request: typeof fetch = fetch): Promise<Answer> {
  const { data, error } = await load<TradeReport>(`/api/trade?digest=${encodeURIComponent(digest)}`, undefined, request);
  return data ? { report: data } : { error };
}

export function Trade({ report, error }: Answer) {
  if (error) {
    return (
      <Card title="Trade">
        <Notice kind={UNKNOWN.includes(error.code) ? 'unknown' : 'error'} reason={error.message} />
      </Card>
    );
  }
  if (!report) return <Card title="Trade"><Skeleton label="trade" /></Card>;

  const { sender, at, swap, diagnoses, unchecked, stamp } = report;
  return (
    <>
      <Card title="Trade" stamp={stamp}>
        {swap ? (
          <p>
            {swap.side === 'buy' ? 'Bought' : 'Sold'} {swap.symbol} · {swap.usd === null ? 'value unknown' : usd(swap.usd)}
          </p>
        ) : (
          <p>This transaction is not a swap. There is nothing to check.</p>
        )}
        <p>{utc(at)}</p>
        <p>
          Sender: <Link href={`/w/${encodeURIComponent(sender)}`}><code>{sender}</code></Link>
        </p>
      </Card>

      {swap && (
        <Card title="Mistakes" stamp={stamp}>
          {diagnoses.length > 0 && <DiagnosisList diagnoses={diagnoses} />}
          {unchecked.length > 0 ? (
            <p>
              Not checked: {unchecked.map((kind) => DIAGNOSES[kind]).join(', ')}. There may be mistakes we did not see:
              the pool is not on Cetus, the trade is under 24 hours old, or price data was missing.
            </p>
          ) : diagnoses.length === 0 && (
            <p>No mistakes found in this trade.</p>
          )}
        </Card>
      )}
    </>
  );
}

export function TradeScreen({ digest }: { digest: string }) {
  const [answer, setAnswer] = useState<Answer>({});
  useEffect(() => {
    void loadTrade(digest).then(setAnswer);
  }, [digest]);
  return <Trade {...answer} />;
}
