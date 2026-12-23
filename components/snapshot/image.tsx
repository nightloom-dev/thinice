// Картинка карточки 1200×675 (SPEC §11.3, DESIGN.md «Карточка») для next/og: только flex и inline-стили, цвета — из globals.css.
import type { CSSProperties, ReactNode } from 'react';
import type { CardSnapshot } from '../../src/contracts';
import { CantSell } from '../figures';
import { Badge, usd, usdFloor, utc } from '../ui';
import { mainSum, queueReason, symbolOf, wordOf } from './index';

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

function Tile({ label, dead, children }: { label: string; dead: boolean; children: ReactNode }) {
  return (
    <div style={{ ...column, flex: 1, justifyContent: 'center', gap: 8, padding: '0 28px', background: 'var(--water)', borderRadius: 16 }}>
      <div style={{ color: 'var(--haze)', fontSize: 22 }}>{label}</div>
      {dead ? <div style={{ display: 'flex', color: 'var(--bad)', fontSize: 40, fontWeight: 800 }}><CantSell /></div> : children}
    </div>
  );
}

const Value = ({ children }: { children: string }) => <div style={{ fontSize: 56, fontWeight: 800, lineHeight: 1.1 }}>{children}</div>;

export function SnapshotImage({ card, colors, site }: { card: CardSnapshot; colors: Record<string, string>; site?: string }) {
  const { level, reason, preliminary } = card.verdict;
  const dead = !!wordOf(card);
  return (
    <div style={{ ...colors, ...column, width: '100%', height: '100%', gap: 24, padding: 48, background: 'var(--snap)', color: 'var(--foam)', fontFamily: 'Geologica', fontWeight: 500, fontSize: 28 }}>
      <div style={{ display: 'flex', flex: 1, gap: 40 }}>
        <div style={{ ...column, width: 620, justifyContent: 'space-between' }}>
          <div style={{ ...column, gap: 4 }}>
            <div style={{ ...clip, width: 590, fontSize: 64, fontWeight: 800, lineHeight: 1.2 }}>{symbolOf({ ...card, symbol: card.symbol.replace(EMOJI, '').trim() })}</div>
            <div style={{ ...clip, color: 'var(--haze)', fontSize: 18 }}>{card.coinType}</div>
          </div>
          <div style={{ display: 'flex' }}>
            <div style={{ display: 'flex', padding: '8px 24px', borderRadius: 999, fontSize: 40, fontWeight: 800, color: `var(--${TONE[level]})`, background: 'var(--wash)', border: `2px solid var(--${TONE[level]})` }}>
              <Badge kind={level} word={wordOf(card)} />
            </div>
          </div>
          <div style={{ ...column }}>
            <div style={{ fontSize: 112, fontWeight: 800, lineHeight: 1.1 }}>{usd(mainSum(card).sumUsd)}</div>
            <div style={{ color: 'var(--haze)' }}>{`comes back from ${usd(card.amountUsd)}`}</div>
          </div>
          <div style={{ display: 'block', lineClamp: 3, fontSize: 24 }}>{preliminary ? `Preliminary: ${reason.text}` : reason.text}</div>
        </div>
        <div style={{ ...column, flex: 1, gap: 16 }}>
          <Tile label="Ice holds up to" dead={dead}>
            <Value>{card.iceHoldsUsd === null ? "Doesn't hold" : usdFloor(card.iceHoldsUsd)}</Value>
            {level !== 'solid' && card.iceHoldsUsd !== null && <div style={{ color: 'var(--haze)', fontSize: 20 }}>If you sell first</div>}
          </Tile>
          <Tile label="You keep if price returns" dead={dead}>
            <Value>{usd(card.returnedUsd)}</Value>
          </Tile>
          <Tile label="You keep if linked wallets exit first" dead={dead}>
            {card.queueUsd === null ? (
              <div style={{ ...column, gap: 4, color: 'var(--unknown)', fontSize: 28 }}>
                <Badge kind="unknown" />
                <div style={{ fontSize: 17 }}>{queueReason(card)}</div>
              </div>
            ) : (
              <Value>{usd(card.queueUsd)}</Value>
            )}
          </Tile>
        </div>
      </div>
      <div style={{ ...column, gap: 12, color: 'var(--haze)', fontSize: 20 }}>
        <div>{`${utc(card.createdAt)} · Sui checkpoint ${card.checkpoint} · Cetus Aggregator prices from ${utc(card.pricesAt)}`}</div>
        <div style={row}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, color: 'var(--foam)', fontSize: 28 }}>
            {/* Логотип — тот же, что в верхней панели. */}
            <svg width="32" height="32" viewBox="0 0 26 26">
              <path d="M13 1l10.4 6v12L13 25 2.6 19V7z" fill={colors['--foam']} />
              <path d="M13 1l-2.2 7.2 4 3.4-4.6 4.8L13 25" fill="none" stroke={colors['--snap']} strokeWidth="2" />
            </svg>
            <div style={{ fontWeight: 800 }}>THINICE</div>
            {site && <div style={{ color: 'var(--haze)', fontSize: 22 }}>{site}</div>}
          </div>
          <div>Not financial advice</div>
        </div>
      </div>
    </div>
  );
}
