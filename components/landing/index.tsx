// Лендинг `/` (docs/design/DESIGN.md «Лендинг `/`»): печатью — что говорят тебе, пером — что посчитали мы. Числа — из снимка, в сеть
// страница не ходит. Время штрихов — в landing.css: первый экран пишет HTML сервера, до скрипта и без него.
import './landing.css';
import Link from 'next/link';
import { Button } from '../ink/forms';
import { Pen, Struck, Wordmark } from '../ink/marks';
import { Writing } from '../ink/writing';
import { day, tokenHref, usd } from '../ui';
import { Anyway } from './anyway';
import { Crash } from './crash';
import { Fall, Raised } from './fall';
import { coins, fall, putUsd, rows } from './model';
import { Rich } from './rich';
import { Shill } from './shill';
import { Who } from './who';

/** Что тебе предлагают купить. Вместо «now» можно поставить имя монеты: больше нигде на странице это слово не стоит. */
const what = 'now';

function Hero({ lost }: { lost: string }) {
  return (
    <Writing as="section" className="hero" answer="landing hero" cssMs={1500}>
      <h1>
        <span className="ti-sr">Buy {what}, bye {lost}</span>
        <span className="bye" aria-hidden="true">
          <span>Buy</span>
          <span>{what}</span>
          <Pen>bye</Pen>
          {/* .tip-dollar — точка в последнем штрихе «$»: отсюда начинается линия падения. */}
          <Pen><Raised>{lost}</Raised><i className="tip-dollar" /></Pen>
        </span>
      </h1>
      <p className="what print-says">Bad-trade detector for{'\u00a0'}Sui</p>
    </Writing>
  );
}

/** Имя и есть ответ. Вопрос — из docs/spec/sources/HACKATHON.md, 6 декабря. */
function Asked({ source, href }: { source: string; href: string }) {
  return (
    <section className="asked">
      <Writing answer="landing asked" cssMs={1500} whenSeen>
        <figure>
          <figcaption className="print-lead">@lofitheyeti asked</figcaption>
          <blockquote className="big">A bad trade detector…<br /><Struck state="around">Who’s building it?</Struck></blockquote>
        </figure>
        <Wordmark />
      </Writing>
      <div className="last">
        <p className="print-text"><Link href={href} prefetch={false}>{source}</Link></p>
        <Button variant="primary" href="/check">Check a trade</Button>
      </div>
    </section>
  );
}

export function Landing() {
  const coin = coins[0]!;
  const { symbol, sumUsd } = rows([coin], putUsd)[0]!;
  const check = tokenHref(coin.coinType, putUsd);
  const { steps } = fall(coin, putUsd);
  // Снимок записан с суммой: без неё не проходит tests/web/landing.test.tsx.
  const hero = <Hero lost={usd(putUsd - sumUsd!)} />;
  return (
    <div className="land ti-page">
      <Writing as="header" className="top" answer="landing top" cssMs={400}>
        <Wordmark />
        <nav className="print-row" aria-label="Site">
          <a href="https://github.com/nightloom-dev/thinice">Code</a>
          <Button variant="primary" size="sm" href="/check">Check a trade</Button>
        </nav>
      </Writing>
      <main>
        {/* Группы нет — падать нечему. */}
        {steps.length ? <Fall putUsd={putUsd} steps={steps}>{hero}</Fall> : hero}
        <Crash />
        <Anyway />
        <Rich />
        <Shill />
        <Who />
        <Asked source={`Real sums from ${day(coin.curve.stamp.at)}: ${symbol}, ${usd(putUsd)}`} href={check} />
      </main>
    </div>
  );
}
