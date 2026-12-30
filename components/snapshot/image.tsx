// next/og supports only flex and inline styles, no woff2 and no classes. Colors come from components/ink/tokens.css.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { headers } from 'next/headers';
import { ImageResponse } from 'next/og';
import type { CSSProperties } from 'react';
import type { CardSnapshot, WalletReport } from '../../src/contracts';
import { count, type Ice, iceState, inPen, pct, shortAddress, STROKE, usd, usdSmall } from '../ink/pen.ts';
import { day, shortType } from '../ui';
import { BEFORE, condition, type Figure, figures, mainSum, preliminaryText, reasonText, summary, symbolOf, wordOf } from './index';

/** stamps: the only text allowed below 30 px. */
export interface Drawing {
  title: string; lead?: string; amountUsd: number; backUsd: number; state: Ice;
  says: string; why?: string; figures?: Figure[]; foot?: string[]; stamps: string[]; reply: string;
}

// next/og loads emoji from a third-party CDN and fails without it, so symbols are drawn without them.
const EMOJI = /\p{Extended_Pictographic}|\p{RI}|\p{EMod}|[\u{E0020}-\u{E007F}]|\u200D|\uFE0F|\u20E3/gu;

function brief({ label, value, note }: Figure, { verdict }: CardSnapshot): Figure {
  const sum = value.includes('$');
  if (!label.startsWith('You keep')) return { label, value, note: sum && verdict.level !== 'solid' ? 'if you sell first' : undefined };
  // "under $0.01 back" is wider than the column.
  return { label: label.replace('You keep if', 'If'), value: value.startsWith('$') ? `${value} back` : value, note: note && !sum && !verdict.preliminary ? 'or none were found' : undefined };
}

export function tokenDrawing(card: CardSnapshot): Drawing {
  const { sumUsd, outcome, state } = mainSum(card);
  const cause = reasonText(card);
  const loss = `${pct(sumUsd / card.amountUsd - 1)}${condition(card)}.`;
  const told = card.verdict.reason.checkId === (outcome ? { linked: 'queue', you: 'exit', 1: '' }[outcome] : 'sellable');
  const place = ` ${BEFORE.toLowerCase()}`;
  return {
    title: `Buying ${symbolOf({ ...card, symbol: card.symbol.replace(EMOJI, '').trim() })}`, lead: 'for ',
    amountUsd: card.amountUsd, backUsd: sumUsd, state,
    says: `${wordOf(card)}. ${told ? loss : cause}`,
    why: `${told ? '' : cause.includes(place) ? loss.replace(place, '') : loss}${preliminaryText(card)}`.trim(),
    figures: figures(card).map((figure) => brief(figure, card)),
    stamps: [day(card.createdAt), shortType(card.coinType)],
    reply: summary(card),
  };
}

export function walletDrawing({ address, paperUsd, handUsd, unpriced, stamp }: WalletReport, hide: boolean): Drawing {
  const skipped = unpriced.length > 0 ? ` ${count(unpriced.length, 'coin')} not checked and not in these sums.` : '';
  return {
    title: 'This wallet shows', amountUsd: paperUsd, backUsd: handUsd, state: iceState(paperUsd, handUsd, unpriced.length > 0),
    says: `${pct(handUsd / paperUsd - 1)} if everything is sold right now.${skipped}`,
    foot: [
      hide ? 'Address hidden.' : `Wallet ${shortAddress(address)}`,
      'Each coin is priced as if sold on its own. LP positions, staking and lending are not counted.',
    ],
    stamps: [day(stamp.at)],
    reply: `This wallet shows ${usd(paperUsd)}. What it can take out right now: ${usdSmall(handUsd)}.${skipped}`,
  };
}

export const cardColors = (css: string): Record<string, string> =>
  Object.fromEntries([...css.matchAll(/(--[\w-]+): (#[\da-f]{6});/g)].map(([, name, hex]) => [name, hex]));

const column: CSSProperties = { display: 'flex', flexDirection: 'column' };
const print: CSSProperties = { fontWeight: 800, letterSpacing: '-0.025em', whiteSpace: 'nowrap' };
const pen: CSSProperties = { fontFamily: 'Nanum Pen Script', fontWeight: 400, letterSpacing: 0, color: 'var(--pen)', whiteSpace: 'nowrap' };
const clip: CSSProperties = { display: 'block', lineClamp: 1, wordBreak: 'break-all' };

// next/og doesn't report the width of a line. In em: exact for amounts in Besley 800, with a margin for letters.
const EM: Record<string, number> = { $: 0.708, 0: 0.657, 1: 0.58, 2: 0.674, 3: 0.594, 4: 0.624, 5: 0.614, 6: 0.634, 7: 0.581, 8: 0.614, 9: 0.634, ',': 0.326, ' ': 0.3 };
const ems = (text: string) => [...text].reduce((sum, c) => sum + (EM[c] ?? (/[MWmw]/.test(c) ? 1.2 : /[A-Z]/.test(c) ? 0.85 : 0.68)) - 0.025, 0);

/** In pixels: stretched through viewBox, the stroke would vary in width. */
function stretch(path: string, width: number, height: number) {
  let i = 0;
  return path.replace(/-?\d+/g, (n) => ((Number(n) * (i++ % 2 ? height : width)) / 100).toFixed(1));
}

/** A Besley 400 character is half the font size on average. */
const lines = (text: string, size: number) => Math.ceil((text.length * size * 0.5) / 1020);

export function CardImage({ drawing, colors, site }: { drawing: Drawing; colors: Record<string, string>; site: string }) {
  const { title, lead = '', amountUsd, backUsd, state, says, why = '', figures, foot = [], stamps: [checked, ...names] } = drawing;
  const back = `${inPen(backUsd)} back`;
  // The pen is 1.42 times larger, and its letters are half as wide.
  const under = 48 * lines(says, 40) + 39 * [why, ...foot].reduce((sum, line) => sum + lines(line, 30), 0)
    + (figures ? (figures.some(({ note }) => note) ? 122 : 83) : 0) + 12 * [why, figures, foot.length].filter(Boolean).length;
  const n = Math.min(104, Math.floor((480 - under) / 2.35), Math.floor(1060 / (ems(lead + usd(amountUsd)) + 0.4 + 1.42 * 0.58 * ems(back))));
  const name = Math.max(30, Math.min(n, Math.floor(1060 / ems(title))));
  const [width, height] = [ems(usd(amountUsd)) * n * 1.08, n * 1.25];
  return (
    <div style={{ ...colors, display: 'flex', width: '100%', height: '100%', background: 'var(--paper)', color: 'var(--ink)', fontFamily: 'Besley', fontWeight: 400, fontSize: 30, lineHeight: 1.3 }}>
      <div style={{ ...column, position: 'absolute', left: 58, top: 40 - name * 0.16, width: 1060, ...print, fontSize: n, lineHeight: 1 }}>
        <div style={{ ...clip, fontSize: name, height: name * 0.91 + n * 0.39 }}>{title}</div>
        <div style={{ display: 'flex' }}>
          {lead && <div style={{ whiteSpace: 'pre' }}>{lead}</div>}
          <div style={{ display: 'flex', position: 'relative' }}>
            {usd(amountUsd)}
            <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ position: 'absolute', left: -width * 0.037, top: -n * 0.04, overflow: 'visible' }}>
              <path d={stretch(STROKE[state], width, height)} fill="none" stroke={colors['--pen']} strokeWidth={n * 0.075} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <div style={{ ...pen, fontSize: n * 1.42, marginLeft: n * 0.34, marginTop: 8 - n * 0.22, transform: 'rotate(-2.3deg)', transformOrigin: 'left bottom' }}>{back}</div>
        </div>
      </div>
      {/* 30 px is the minimum for everything but `stamps`: in a phone's feed the card is 3.5 times smaller. */}
      <div style={{ ...column, position: 'absolute', left: 58, right: 58, bottom: 36, gap: 12, color: 'var(--ink-soft)' }}>
        <div style={{ color: 'var(--ink)', fontSize: 40, lineHeight: 1.2 }}>{says}</div>
        {why && <div>{why}</div>}
        {figures && (
          <div style={{ display: 'flex', gap: 28 }}>
            {figures.map(({ label, value, note }, i) => (
              <div key={label} style={{ ...column, width: [350, 278, 400][i] }}>
                <div>{label}</div>
                <div style={{ color: 'var(--ink)', fontSize: 34, fontWeight: 800 }}>{value}</div>
                {note && <div>{note}</div>}
              </div>
            ))}
          </div>
        )}
        {foot.length > 0 && <div style={column}>{foot.map((line) => <div key={line}>{line}</div>)}</div>}
        <div style={column}>
          <div style={{ ...clip, fontSize: 20 }}>{checked}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <div style={{ ...column, width: 810 }}>
              {names.map((line) => <div key={line} style={{ ...clip, fontSize: 20 }}>{line}</div>)}
              <div style={clip}>{`${site} · Not financial advice`}</div>
            </div>
            <div style={{ display: 'flex', lineHeight: 0.8 }}>
              <div style={{ ...pen, fontSize: 82 }}>thin</div>
              <div style={{ ...print, color: 'var(--ink)', fontSize: 54, marginTop: 16, marginLeft: 6 }}>ICE</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The text of the post goes in the `x-card-text` header, so its numbers can't differ from the picture's. */
export async function cardPicture(drawing: Drawing, extra?: Record<string, string>) {
  // Literal paths: with a variable path next build traces the whole project into the function.
  const [css, regular, bold, hand] = await Promise.all([
    readFile(join(process.cwd(), 'components/ink/tokens.css'), 'utf8'),
    readFile(join(process.cwd(), 'public/fonts/besley-400.ttf')),
    readFile(join(process.cwd(), 'public/fonts/besley-800.ttf')),
    readFile(join(process.cwd(), 'public/fonts/nanum-pen.ttf')),
  ]);
  return new ImageResponse(
    <CardImage drawing={drawing} colors={cardColors(css)} site={(await headers()).get('host') ?? 'THINICE'} />,
    {
      width: 1200, height: 675,
      headers: { ...extra, 'x-card-text': new URLSearchParams({ text: drawing.reply }).toString() },
      fonts: [
        { name: 'Besley', data: regular, weight: 400 }, { name: 'Besley', data: bold, weight: 800 },
        { name: 'Nanum Pen Script', data: hand, weight: 400 },
      ],
    },
  );
}
