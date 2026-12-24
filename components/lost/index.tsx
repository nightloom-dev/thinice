'use client';
import { useParams } from 'next/navigation';
import { Verdict } from '../ink/text';
import { SmartInput } from '../smart-input';
import { CoinType } from '../ui';

export function Lost() {
  const { coinType, address } = useParams<{ coinType?: string; address?: string }>();
  const asked = decodeURIComponent(coinType ?? address ?? '');
  // Only a name or an address: anyone can put a whole phrase into a link.
  const name = /^[\p{L}\p{N}_:]+$/u.test(asked) ? asked : '';
  return (
    <>
      {!name ? <Verdict title="This page" say="does not exist" reason="Check a coin, a wallet or a past trade instead." />
        : <Verdict title={<span className="lost-name"><CoinType>{name}</CoinType></span>} say="not found"
            reason={name.startsWith('0x') ? 'Check that the address is complete.' : 'Paste the address of the coin: a name is easy to copy.'} />}
      <SmartInput />
    </>
  );
}
