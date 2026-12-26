'use client';
// «You’re rich, on paper» (docs/design/DESIGN.md «Лендинг `/`»): настоящий кошелёк одной полосой в масштабе, пером заштриховано то, что
// не вернётся. Суммы — `/api/wallet`, те же, что на вкладке «In hand now»; пишет их record.mjs.
import './rich.css';
import { useRef } from 'react';
import { Pen, Struck } from '../ink/marks';
import { lossLevel, usd, usdSmall } from '../ink/pen.ts';
import { Both, high, useScroll } from '../ink/scroll';
import { reducedMotion } from '../ink/writing';
import { day } from '../ui';
import { Raised } from './fall';
import wallet from './wallet.json';

interface Part { symbol: string; paperUsd: number; handUsd: number }

/** Тоньше сотой доли полосы: такой отрезок уже самой черты пера. */
const isThin = ({ paperUsd }: Part) => paperUsd * 100 < wallet.paperUsd;

/** Монеты полосы, от большей к меньшей. Тонкие — одним отрезком: подписать их по одной негде. */
function parts(): Part[] {
  const thin = wallet.positions.filter(isThin);
  if (thin.length < 2) return wallet.positions;
  const sum = (of: 'paperUsd' | 'handUsd') => thin.reduce((total, coin) => total + coin[of], 0);
  return [...wallet.positions.filter((coin) => !isThin(coin)), { symbol: `${thin.length} more`, paperUsd: sum('paperUsd'), handUsd: sum('handUsd') }];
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
  const { symbol, paperUsd, handUsd } = coin, thin = isThin(coin), back = handUsd / paperUsd, lost = 1 - back;
  // Сколько раз провести: в строке ширина отрезка — доля полосы, в столбце — вся полоса (rich.css).
  const times = (across: number) => hatch(Math.max(2, Math.round(lost * across)));
  return (
    <li className={thin ? 'is-thin' : undefined} style={{ flexGrow: paperUsd }}>
      <span className="print-event">{symbol}</span>
      {!thin && lossLevel(paperUsd, handUsd) !== 'solid' && (
        <svg className="hatch" style={{ left: `${back * 100}%`, width: `${lost * 100}%` }} viewBox="0 0 100 100" preserveAspectRatio="none">
          <path className="ti-stroke is-row" d={times((52 * paperUsd) / wallet.paperUsd)} />
          <path className="ti-stroke is-column" d={times(20)} />
        </svg>
      )}
    </li>
  );
}

export function Rich() {
  const { paperUsd, handUsd, unpriced, stamp } = wallet, coins = parts();
  const bar = useRef<HTMLUListElement>(null), drawn = useRef<number>(null), before = useRef(0);
  // Штрихует прокрутка: начинает, когда на экране половина полосы, и кончает через четверть окна. Не быстрее руки — вся за 0,7 с.
  // `--hatched` нет — заштриховано всё: так в HTML сервера и при prefers-reduced-motion.
  const again = useScroll((now) => {
    if (reducedMotion()) return;
    const { top, height } = bar.current!.getBoundingClientRect(), tall = high();
    const past = tall * 0.9 - Math.min(height / 2, tall * 0.3) - top;
    const goal = Math.max(0, Math.min(1, past / (tall / 4)));
    const from = drawn.current ?? goal, most = Math.min(now - before.current, 40) / 700;
    before.current = now;
    drawn.current = from + Math.max(-most, Math.min(most, goal - from));
    bar.current!.style.setProperty('--hatched', drawn.current.toFixed(4));
    if (Math.abs(goal - from) > most) again();
  });
  return (
    <section className="rich">
      <Both as="h2" className="big">You’re rich <Pen>on paper</Pen></Both>
      <p className="ti-sr">
        A real wallet shows {usd(paperUsd)} on paper. If you sell first, {usd(handUsd)} comes back:{' '}
        {coins.map((coin) => `${coin.symbol} pays ${usdSmall(coin.handUsd)} of ${usdSmall(coin.paperUsd)}`).join(', ')}.
      </p>
      <div aria-hidden="true">
        <ul className="bar" ref={bar}>{coins.map((coin, i) => <Coin key={i} coin={coin} />)}</ul>
        <Both className="rich-sum">
          <p className="paper"><Struck amountUsd={paperUsd} backUsd={handUsd} blocked={unpriced > 0} /></p>
          <Pen as="p"><span><Raised>{usd(handUsd)}</Raised></span><small>if you sell first</small></Pen>
        </Both>
      </div>
      <p className="print-text">
        A real wallet on {day(stamp.at)}. Not counted: LP positions, staking, lending
        {unpriced > 0 && ` and ${unpriced} coin${unpriced === 1 ? '' : 's'} with no price or no exit quote`}.
      </p>
    </section>
  );
}
