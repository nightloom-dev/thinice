// Картинка карточки 1200×675 (SPEC §11.3, DESIGN.md «Card for X»). Рисунок один — для монеты и кошелька, на странице и в окне.
// next/og знает только flex и inline-стили: ни woff2, ни классов. Цвета — из components/ink/tokens.css.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { headers } from 'next/headers';
import { ImageResponse } from 'next/og';
import type { CSSProperties } from 'react';
import type { CardSnapshot, WalletReport } from '../../src/contracts';
import { count, type Ice, iceState, inPen, pct, shortAddress, STROKE, usd, usdSmall } from '../ink/pen.ts';
import { utc } from '../ui';
import { BEFORE, condition, type Figure, figures, mainSum, preliminaryText, reasonText, summary, symbolOf, wordOf } from './index';

/** Всё, что на картинке. `stamps` — тип монеты, время и чекпоинт: только им можно быть мельче 22 px. `reply` — текст поста к ней. */
export interface Drawing {
  title: string; lead?: string; amountUsd: number; backUsd: number; state: Ice;
  says: string; why?: string; figures?: Figure[]; foot?: string[]; stamps: string[]; reply: string;
}

// Эмодзи next/og рисует картинками с чужого CDN и без него падает целиком: символ монеты пишем без них.
const EMOJI = /\p{Extended_Pictographic}|\p{RI}|\p{EMod}|[\u{E0020}-\u{E007F}]|\u200D|\uFE0F|\u20E3/gu;

export function tokenDrawing(card: CardSnapshot): Drawing {
  const { sumUsd, outcome, state } = mainSum(card);
  const cause = reasonText(card);
  const loss = `${pct(sumUsd / card.amountUsd - 1)}${condition(card)}.`;
  // Крупно — причина вердикта, под ней потеря. Причина о том же исходе назвала бы ту же потерю второй раз: тогда крупно сама потеря.
  const told = card.verdict.reason.checkId === (outcome ? { linked: 'queue', you: 'exit' }[outcome] : 'sellable');
  // Куда вернётся цена, говорим один раз: сказала причина — в потере коротко, сноски к цифре нет.
  const place = ` ${BEFORE.toLowerCase()}`;
  return {
    title: `Buying ${symbolOf({ ...card, symbol: card.symbol.replace(EMOJI, '').trim() })}`, lead: 'for ',
    amountUsd: card.amountUsd, backUsd: sumUsd, state,
    says: `${wordOf(card)}. ${told ? loss : cause}`,
    why: `${told ? '' : cause.includes(place) ? loss.replace(place, '') : loss}${preliminaryText(card)}`.trim(),
    figures: figures(card).map((figure) => (figure.note === BEFORE ? { ...figure, note: undefined } : figure)),
    stamps: [card.coinType, `Checked ${utc(card.createdAt)} · Sui checkpoint ${card.checkpoint} · prices from ${utc(card.pricesAt)}`],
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
    stamps: [`Checked ${utc(stamp.at)} · ${stamp.source}`],
    reply: `This wallet shows ${usd(paperUsd)}. What it can take out right now: ${usdSmall(handUsd)}.${skipped}`,
  };
}

/** Цвета дизайн-системы: next/og таблицы стилей не читает. */
export const cardColors = (css: string): Record<string, string> =>
  Object.fromEntries([...css.matchAll(/(--[\w-]+): (#[\da-f]{6});/g)].map(([, name, hex]) => [name, hex]));

const column: CSSProperties = { display: 'flex', flexDirection: 'column' };
const print: CSSProperties = { fontWeight: 800, letterSpacing: '-0.025em', whiteSpace: 'nowrap' };
const pen: CSSProperties = { fontFamily: 'Nanum Pen Script', fontWeight: 400, letterSpacing: 0, color: 'var(--pen)', whiteSpace: 'nowrap' };
// Имена и типы монет бывают любой длины: лишнее обрезаем, чтобы цифры не уехали.
const clip: CSSProperties = { display: 'block', lineClamp: 1, wordBreak: 'break-all' };

// Ширину строки next/og не сообщает. Знаки суммы — точная ширина в Besley 800 в em, буквы — с запасом.
const EM: Record<string, number> = { $: 0.708, 0: 0.657, 1: 0.58, 2: 0.674, 3: 0.594, 4: 0.624, 5: 0.614, 6: 0.634, 7: 0.581, 8: 0.614, 9: 0.634, ',': 0.326, ' ': 0.3 };
const ems = (text: string) => [...text].reduce((sum, c) => sum + (EM[c] ?? (/[MWmw]/.test(c) ? 1.2 : /[A-Z]/.test(c) ? 0.85 : 0.68)) - 0.025, 0);

/** Контур из сетки 100×100 в пикселях: растянутый через viewBox штрих стал бы разной толщины. */
function stretch(path: string, width: number, height: number) {
  let i = 0;
  return path.replace(/-?\d+/g, (n) => ((Number(n) * (i++ % 2 ? height : width)) / 100).toFixed(1));
}

export function CardImage({ drawing, colors, site }: { drawing: Drawing; colors: Record<string, string>; site: string }) {
  const { title, lead = '', amountUsd, backUsd, state, says, why, figures, foot = [], stamps } = drawing;
  const back = `${inPen(backUsd)} back`;
  // Кегль один на обе строки: такой, чтобы длинная влезла. Рукописный — в 1.42 раза крупнее, буквы в нём вдвое уже.
  // Чем больше строк под суммами, тем мельче заголовок, иначе они сошлись бы.
  const n = Math.max(48, Math.min(why ? 84 : figures ? 96 : 104, Math.floor(1060 / Math.max(ems(title), ems(lead + usd(amountUsd)) + 0.4 + 1.42 * 0.58 * ems(back)))));
  // Под суммами три цифры — строки плотнее и выше; без них воздух, как в макете.
  const [base, row] = figures ? [40 + n * 0.75, n * 1.3] : [152, 152];
  const [width, height] = [ems(usd(amountUsd)) * n * 1.08, n * 1.25];
  return (
    <div style={{ ...colors, display: 'flex', width: '100%', height: '100%', background: 'var(--paper)', color: 'var(--ink)', fontFamily: 'Besley', fontWeight: 400, fontSize: 16, lineHeight: 1.35 }}>
      <div style={{ ...column, position: 'absolute', left: 58, top: base - n * 0.91, width: 1060, ...print, fontSize: n, lineHeight: 1 }}>
        <div style={{ ...clip, height: row }}>{title}</div>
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
      {/* Картинку смотрят в ленте телефона, втрое мельче: 22 px — нижняя граница для всего, кроме `stamps`. */}
      <div style={{ ...column, position: 'absolute', left: 58, right: 58, bottom: 36, gap: 12, color: 'var(--ink-soft)', fontSize: 22, lineHeight: 1.3 }}>
        <div style={{ color: 'var(--ink)', fontSize: figures ? 40 : 30, lineHeight: 1.2 }}>{says}</div>
        {why && <div>{why}</div>}
        {figures && (
          <div style={{ display: 'flex', gap: 28 }}>
            {figures.map(({ label, value, note }, i) => (
              // Ширина — по самой длинной подписи каждой цифры: подписи стоят в одну строку, цифры — вровень.
              <div key={label} style={{ ...column, width: [340, 288, 400][i] }}>
                <div>{label}</div>
                <div style={{ color: 'var(--ink)', fontSize: 34, fontWeight: 800 }}>{value}</div>
                {note && <div>{note}</div>}
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div style={{ ...column, width: 810 }}>
            {foot.map((line) => <div key={line}>{line}</div>)}
            {stamps.map((line) => <div key={line} style={{ ...clip, fontSize: 16 }}>{line}</div>)}
            <div style={clip}>{`${site} · Not financial advice`}</div>
          </div>
          <div style={{ display: 'flex', lineHeight: 1 }}>
            <div style={{ ...pen, fontSize: 82 }}>thin</div>
            <div style={{ ...print, color: 'var(--ink)', fontSize: 54, marginTop: 16, marginLeft: 6 }}>ICE</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** PNG и текст поста к нему — в заголовке `x-card-text`: окно берёт одно и другое разом, числа в них не разойдутся. */
export async function cardPicture(drawing: Drawing, extra?: Record<string, string>) {
  // Пути — литералами в каждом вызове: путь из переменной заставляет next build тащить в функцию весь проект.
  const [css, regular, bold, hand] = await Promise.all([
    readFile(join(process.cwd(), 'components/ink/tokens.css'), 'utf8'),
    readFile(join(process.cwd(), 'public/fonts/besley-400.ttf')),
    readFile(join(process.cwd(), 'public/fonts/besley-800.ttf')),
    readFile(join(process.cwd(), 'public/fonts/nanum-pen.ttf')),
  ]);
  return new ImageResponse(
    // Адрес сайта на картинке — тот, по которому её открыли.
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
