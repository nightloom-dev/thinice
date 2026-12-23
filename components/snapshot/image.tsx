// Картинка карточки 1200×675 (SPEC §11.3) для next/og: только flex и inline-стили, цвета — переменные из globals.css.
import type { CSSProperties, ReactNode } from 'react';
import type { CardSnapshot } from '../../src/contracts';
import { Badge, usd, usdFloor, utc } from '../ui';
import { queueReason, symbolOf } from './index';

const row: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 24 };
const column: CSSProperties = { display: 'flex', flexDirection: 'column' };
// Имена и типы монет бывают любой длины: лишнее обрезаем, чтобы цифры не уехали.
const clip: CSSProperties = { display: 'block', lineClamp: 1, wordBreak: 'break-all' };

// Эмодзи next/og рисует картинками с чужого CDN и без него падает целиком: символ монеты пишем без них.
const EMOJI = /\p{Extended_Pictographic}|\p{RI}|\p{EMod}|[\u{E0020}-\u{E007F}]|\u200D|\uFE0F|\u20E3/gu;

const TONE = { solid: 'good', cracking: 'warn', broken: 'bad' } as const;

/** next/og таблицы стилей не читает и темы не знает: из `light-dark()` берём тёмную. */
export const cardColors = (css: string): Record<string, string> =>
  Object.fromEntries([...css.matchAll(/(--[\w-]+): (?:light-dark\(#[\da-f]{6}, )?(#[\da-f]{6})\)?;/g)].map(([, name, hex]) => [name, hex]));

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ ...column, flex: 1, gap: 12, padding: 24, background: 'var(--wash)', border: '1px solid var(--line)', borderRadius: 16 }}>
      <div style={{ color: 'var(--mute)', fontSize: 24, height: 64 }}>{label}</div>
      {children}
    </div>
  );
}

const Value = ({ children }: { children: string }) => <div style={{ fontSize: 50, lineHeight: 1.2 }}>{children}</div>;

export function SnapshotImage({ card, colors }: { card: CardSnapshot; colors: Record<string, string> }) {
  const { level, reason, preliminary } = card.verdict;
  return (
    <div style={{ ...colors, ...column, justifyContent: 'space-between', width: '100%', height: '100%', padding: 48, background: 'var(--bg)', color: 'var(--ink)', fontSize: 28 }}>
      <div style={{ ...row, color: 'var(--mute)' }}>
        <div>THINICE</div>
        <div>{utc(card.createdAt)}</div>
      </div>
      <div style={{ ...column, gap: 4 }}>
        <div style={{ ...row, fontSize: 68, lineHeight: 1.2 }}>
          <div style={{ ...clip, flex: 1 }}>{symbolOf({ ...card, symbol: card.symbol.replace(EMOJI, '').trim() })}</div>
          <div style={{ flexShrink: 0 }}>{`${usd(card.amountUsd)} in`}</div>
        </div>
        <div style={{ ...clip, color: 'var(--mute)', fontSize: 20 }}>{card.coinType}</div>
      </div>
      <div style={{ ...row, justifyContent: 'flex-start' }}>
        <div style={{ display: 'flex', flexShrink: 0, padding: '8px 24px', borderRadius: 999, fontSize: 40, color: `var(--${TONE[level]})`, background: 'var(--wash)', border: `2px solid var(--${TONE[level]})` }}>
          <Badge kind={level} />
        </div>
        <div style={{ display: 'block', flex: 1, lineClamp: 3 }}>{preliminary ? `Preliminary: ${reason.text}` : reason.text}</div>
      </div>
      <div style={{ display: 'flex', gap: 24 }}>
        <Tile label="Ice holds up to">
          <Value>{card.iceHoldsUsd === null ? "Doesn't hold" : usdFloor(card.iceHoldsUsd)}</Value>
        </Tile>
        <Tile label="You keep if price returns">
          <Value>{usd(card.returnedUsd)}</Value>
        </Tile>
        <Tile label="You keep if linked wallets exit first">
          {card.queueUsd === null ? (
            <div style={{ ...column, gap: 4, color: 'var(--unknown)', fontSize: 28 }}>
              <Badge kind="unknown" />
              <div style={{ fontSize: 18 }}>{queueReason(card)}</div>
            </div>
          ) : (
            <Value>{usd(card.queueUsd)}</Value>
          )}
        </Tile>
      </div>
      <div style={{ ...row, color: 'var(--mute)', fontSize: 22 }}>
        <div>{`Sui checkpoint ${card.checkpoint} · Cetus Aggregator prices from ${utc(card.pricesAt)}`}</div>
        <div>Not financial advice</div>
      </div>
    </div>
  );
}
