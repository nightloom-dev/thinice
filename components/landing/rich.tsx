'use client';
// «You’re rich, on paper» (docs/design/DESIGN.md «Лендинг `/`»): настоящий кошелёк одной полосой в масштабе, пером заштриховано то, что
// не вернётся: сначала если продать первым, потом — если последним. Первая сумма — `/api/wallet`, та же, что на вкладке «In hand now»,
// вторую считает record.mjs, он же пишет обе.
import './rich.css';
import { type CSSProperties, useRef, useState } from 'react';
import { Pen, Struck } from '../ink/marks';
import { backText, lossLevel, usd, usdSmall } from '../ink/pen.ts';
import { Both, high, useScroll } from '../ink/scroll';
import { reducedMotion } from '../ink/writing';
import { day } from '../ui';
import { Raised } from './fall';
import wallet from './wallet.json';

/** `lastUsd` — раньше продала самая тяжёлая группа монеты; `atMost` — известен только предел сверху (ADR-0037). */
interface Part { symbol: string; paperUsd: number; handUsd: number; lastUsd: number; atMost?: boolean }
type Recorded = Omit<Part, 'lastUsd'> & { lastUsd?: number };

const positions = (wallet.positions as Recorded[]).map((coin): Part => ({ ...coin, lastUsd: coin.lastUsd ?? coin.handUsd }));

/** Тоньше сотой доли полосы: такой отрезок уже самой черты пера. Граница та же, что в record.mjs. */
const isThin = ({ paperUsd }: Part) => paperUsd * 100 < wallet.paperUsd;

/** Монеты полосы, от большей к меньшей. Тонкие — одним отрезком: подписать их по одной негде. */
function parts(): Part[] {
  const thin = positions.filter(isThin);
  if (thin.length < 2) return positions;
  const sum = (of: 'paperUsd' | 'handUsd' | 'lastUsd') => thin.reduce((total, coin) => total + coin[of], 0);
  return [...positions.filter((coin) => !isThin(coin)), { symbol: `${thin.length} more`, paperUsd: sum('paperUsd'), handUsd: sum('handUsd'), lastUsd: sum('lastUsd') }];
}

/** Штриховка справа налево, `n` раз туда и обратно. Дрожание руки постоянное: одинаковое на сервере и в браузере. */
function hatch(n: number) {
  const step = 100 / n;
  return `M${Array.from({ length: n }, (_, i) => {
    const right = 100 - i * step;
    return `${(right - step * 0.12).toFixed(1)} ${4 + ((i * 7) % 5) * 0.7}L${(right - step * 0.62).toFixed(1)} ${96 - ((i * 3) % 4) * 0.8}`;
  }).join('L')}`;
}

/** Отрезок монеты. Держит — без штриховки: граница та же, что у «Sells close to its paper price». */
function Coin({ coin }: { coin: Part }) {
  const { symbol, paperUsd, handUsd, lastUsd } = coin, thin = isThin(coin), back = lastUsd / paperUsd, lost = 1 - back;
  // Какую часть штриховки проводит первая стадия. Монета держит, пока не продали другие, — вся достаётся второй.
  const first = lossLevel(paperUsd, handUsd) === 'solid' ? 0 : (1 - handUsd / paperUsd) / lost;
  // Сколько раз провести: в строке ширина отрезка — доля полосы, в столбце — вся полоса (rich.css).
  const times = (across: number) => hatch(Math.max(2, Math.round(lost * across)));
  return (
    <li className={thin ? 'is-thin' : undefined} style={{ flexGrow: paperUsd }}>
      <span className="print-event">{symbol}</span>
      {!thin && lossLevel(paperUsd, lastUsd) !== 'solid' && (
        <svg className="hatch" style={{ left: `${back * 100}%`, width: `${lost * 100}%`, '--first': first } as CSSProperties} viewBox="0 0 100 100" preserveAspectRatio="none">
          <path className="ti-stroke is-row" d={times((52 * paperUsd) / wallet.paperUsd)} />
          <path className="ti-stroke is-column" d={times(20)} />
        </svg>
      )}
    </li>
  );
}

/** Какая часть пути пройдена: от 0 до 1. */
const part = (share: number) => Math.max(0, Math.min(1, share));

export function Rich() {
  const { paperUsd, handUsd, lastUsd, atMost, unpriced, stamp } = wallet, coins = parts();
  const bar = useRef<HTMLUListElement>(null), drawn = useRef<number>(null), before = useRef(0);
  // Сколько второй стадии пройдено: 0 — «first», 1 — «last». В HTML сервера и при prefers-reduced-motion — конец.
  const [late, setLate] = useState(1);
  // Штрихует прокрутка. Первая стадия начинается, когда на экране половина полосы, и кончается через четверть окна; вторая — когда
  // сумма под полосой уже видна целиком. Каждая не быстрее руки — 0,7 с. `--hatched` — от 0 до 2, нет его — заштриховано всё.
  const again = useScroll((now) => {
    if (reducedMotion()) return;
    const { top, height } = bar.current!.getBoundingClientRect(), { bottom } = bar.current!.parentElement!.getBoundingClientRect(), tall = high();
    const goal = part((tall * 0.9 - Math.min(height / 2, tall * 0.3) - top) / (tall / 4)) + part((tall * 0.9 - bottom) / (tall * 0.15));
    const from = drawn.current ?? goal, most = Math.min(now - before.current, 40) / 700;
    before.current = now;
    drawn.current = from + Math.max(-most, Math.min(most, goal - from));
    const hatched = drawn.current.toFixed(4);
    bar.current!.style.setProperty('--hatched', hatched);
    setLate(part(Number(hatched) - 1));
    if (Math.abs(goal - from) > most) again();
  });
  const back = handUsd + (lastUsd - handUsd) * late, under = atMost && late > 0;
  const each = (says: (coin: Part) => string) => coins.map((coin) => `${coin.symbol} pays ${says(coin)}`).join(', ');
  return (
    <section className="rich">
      <Both as="h2" className="big">You’re rich <Pen>on paper</Pen></Both>
      <p className="ti-sr">
        A real wallet shows {usd(paperUsd)} on paper. If you sell first, {usd(handUsd)} comes back:{' '}
        {each((coin) => `${usdSmall(coin.handUsd)} of ${usdSmall(coin.paperUsd)}`)}.
        {' '}If you sell last, {backText(lastUsd, atMost)} comes back: {each((coin) => backText(coin.lastUsd, coin.atMost))}.
      </p>
      <div aria-hidden="true">
        <ul className="bar" ref={bar}>{coins.map((coin, i) => <Coin key={i} coin={coin} />)}</ul>
        <Both className="rich-sum" at={0.97}>
          <p className="paper"><Struck amountUsd={paperUsd} backUsd={back} blocked={unpriced > 0} /></p>
          <Pen as="p">
            <span>{under && <span className="under">under </span>}<Raised>{usd(under ? Math.ceil(back) : back)}</Raised></span>
            <small>if you sell {late === 0 ? 'first' : late < 1 ? 'later' : 'last'}</small>
          </Pen>
        </Both>
      </div>
      <p className="print-text">
        A real wallet on {day(stamp.at)}. Not counted: LP positions, staking, lending
        {unpriced > 0 && ` and ${unpriced} coin${unpriced === 1 ? '' : 's'} with no price or no exit quote`}. “Last” is after each coin’s biggest linked group.
      </p>
    </section>
  );
}
