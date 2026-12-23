// Вкладка «In hand now»: сколько кошелёк стоит на экране и сколько вернётся, если продать всё. Чистый вид, без запросов.
import { DEFAULT_AMOUNT_USD } from '../../lib/thresholds';
import type { Position, WalletReport } from '../../src/contracts';
import { type Holding, HoldingsTable } from '../ink/lists';
import { iceState } from '../ink/pen';
import { Verdict } from '../ink/text';
import { WalletCard } from '../snapshot/dialog';
import { StampLabel, tokenHref } from '../ui';

/** Свой кошелёк или чужой: чужой своим не называем. */
export const whose = (own: boolean) => (own ? 'Your wallet' : 'This wallet');

function why({ note, paperUsd, handUsd }: Position, own: boolean): string | undefined {
  if (note === 'This wallet is the market') return `${whose(own)} is the market`;
  if (note) return note;
  // Причины в отчёте нет: называем только посчитанную разницу.
  return iceState(paperUsd, handUsd) === 'holds' ? undefined : `Sells for ${Math.round(100 * (1 - handUsd / paperUsd))}% less than on paper`;
}

/** Пустая таблица, пока отчёт в пути: место под ответ занято заранее. */
const BLANK: Holding[] = [1, 2, 3, 4, 5].map((id) => ({ id: `${id}`, token: '\u00a0', address: '\u00a0', why: '\u00a0' }));

/** `report` нет — отчёт ещё в пути. */
export function Hand({ report, own }: { report?: WalletReport; own: boolean }) {
  const { paperUsd = 0, handUsd = 0, positions = [], unpriced = [], stamp } = report ?? {};
  const row = (coinType: string, symbol: string) => ({
    id: coinType, token: symbol, address: coinType, href: tokenHref(coinType, DEFAULT_AMOUNT_USD),
  });
  const rows: Holding[] = [
    ...positions.map((position) => ({
      ...row(position.coinType, position.symbol), paperUsd: position.paperUsd, handUsd: position.handUsd, why: why(position, own),
    })),
    ...unpriced.map(({ coinType, symbol }) => ({ ...row(coinType, symbol), why: 'No price or no exit quote right now' })),
  ];
  const skipped = unpriced.length > 0
    && `${unpriced.length} ${unpriced.length === 1 ? 'coin was' : 'coins were'} not checked: no price or no exit quote right now.`;

  return (
    <>
      {!report ? <Verdict title={whose(own)} say="reading the coins" busy reason="Each coin is checked against its own pools." />
        : positions.length === 0 ? (
          <Verdict title={whose(own)} say={skipped ? 'not checked' : 'nothing to sell'} reason={skipped || 'No positions worth more than $1 found.'} />
        ) : (
          <Verdict long title={<>{whose(own)}{' '}<br />shows</>} amount={paperUsd} back={handUsd}
            state={iceState(paperUsd, handUsd, unpriced.length > 0)}
            reason={<>
              if {own ? 'you sell' : 'it sells'} everything now.
              {iceState(paperUsd, handUsd) !== 'holds' && ' The rest only exists on the screen.'}
              {skipped && ` ${skipped} Not in these sums.`}
            </>} />
        )}
      <p className="fine">
        Each coin is priced as if sold on its own. LP positions, staking and lending are not counted.<br />
        {stamp ? <StampLabel stamp={stamp} /> : '\u00a0'}
      </p>
      {(!report || rows.length > 0) && <HoldingsTable rows={report ? rows : BLANK} waiting={!report} />}
      {report && positions.length > 0 && <WalletCard address={report.address} />}
    </>
  );
}
