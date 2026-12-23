'use client';
// «Ничего не нашли» (ADR-0031): по адресу или имени из ссылки нет ни монеты, ни кошелька. Поле и примеры — тут же.
import { useParams } from 'next/navigation';
import { Verdict } from '../ink/text';
import { SmartInput } from '../smart-input';

export function Lost() {
  const { coinType, address } = useParams<{ coinType?: string; address?: string }>();
  const asked = decodeURIComponent(coinType ?? address ?? '');
  // Крупной печатью — только имя или адрес: целую фразу в ссылку мог вписать кто угодно.
  const name = /^[\p{L}\p{N}_:]+$/u.test(asked) ? asked : '';
  const title = <>We found nothing called <span className="lost-name">{name}</span></>;
  return (
    <>
      {!name ? <Verdict title="This page" say="does not exist" reason="Check a coin, a wallet or a past trade instead." />
        : name.startsWith('0x') ? <Verdict title={title} say="nothing at this address" reason="We found no coin and no wallet here. Check that the address is complete." />
          : <Verdict title={title} say="nothing to check" reason="A name is easy to copy, so the address of the coin is safer. Paste the address." />}
      <SmartInput />
    </>
  );
}
