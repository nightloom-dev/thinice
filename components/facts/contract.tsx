// Строка Contract: что может создатель и продаётся ли монета (SPEC §5.1, §5.2). Тексты проверок приходят из маршрута.
import type { Check, TokenResponse } from '../../src/contracts';
import { cx, shortAddress } from '../ink/pen.ts';
import { StampLabel, typeParts } from '../ui';
import { type Answer, BLANK, Checks, Explorer, type FactProps, useHeld } from './parts.tsx';

const CAN: Partial<Record<Check['id'], string>> = {
  sellable: 'cannot be sold', mint: 'can mint more', freeze: 'can freeze balances', upgrade: 'can change the code',
};

export function contractAnswer(data?: Pick<TokenResponse, 'rights' | 'sellable'>): Answer {
  if (!data) return {};
  const checks = [data.sellable, ...data.rights.checks];
  const found = (status: Check['status']) => checks.find((check) => check.status === status);
  const bad = found('danger') ?? found('warn');
  // TreasuryCap у контракта — ещё не «can mint more»: выпускает он по своим правилам.
  if (bad) return { truth: bad.id === 'mint' && bad.status === 'warn' ? 'a contract controls minting' : CAN[bad.id], state: bad.status === 'danger' ? 'through' : 'cracks' };
  // Не проверено хотя бы одно — «nothing dangerous» сказать нельзя.
  return found('unknown') ? {} : { truth: 'nothing dangerous', state: 'holds' };
}

export function Contract({ coinType, state: { token } }: Pick<FactProps, 'state'> & { coinType: string }) {
  const { data, held } = useHeld(token);
  const creator = data?.rights.creator;
  const { rights, sellable } = token.data ?? {};
  return (
    <section className="detail" aria-label="Token rights">
      <Checks error={token.error?.message} held={!!held}
        checks={data ? [...data.rights.checks, data.sellable] : ['Minting', 'Freezing', 'Upgrades', 'Sellability'].map((title) => ({ title }))} />
      {data?.rights.notes.map((note) => <p key={note} className={held || undefined}>{note}</p>)}
      {/* О продаже может сказать другой источник (рынка нет, проба не собралась): он назван здесь же, место под обе подписи занято до ответа. */}
      <p className="fine rights-from">
        {rights ? <StampLabel stamp={rights.stamp} /> : BLANK}
        {rights && sellable && sellable.source !== rights.stamp.source && `, ${sellable.title}: ${sellable.source}`}
      </p>
      <p className="fine">Coin address: <Explorer kind="coin" id={coinType}><code>{typeParts(coinType)}</code></Explorer></p>
      {creator && <p className={cx('fine', held)}>Creator: <Explorer kind="account" id={creator}>{shortAddress(creator)}</Explorer></p>}
    </section>
  );
}
