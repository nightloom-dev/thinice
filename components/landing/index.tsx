// Лендинг `/` (docs/design/DESIGN.md «Лендинг `/`»): печатью — что говорят тебе, пером — что посчитали мы. Числа — из снимка, в сеть
// страница не ходит. Время штрихов — в landing.css: первый экран пишет HTML сервера, до скрипта и без него.
import './landing.css';
import Link from 'next/link';
import { Button } from '../ink/forms';
import { Pen, Struck, Wordmark } from '../ink/marks';
import { Writing } from '../ink/writing';
import { day, tokenHref, usd } from '../ui';
import { coins, putUsd, rows } from './model';

/** Что тебе предлагают купить. Вместо «now» можно поставить имя монеты: больше нигде на странице это слово не стоит. */
const what = 'now';

/** Запятая рукописного шрифта висит слишком низко: внутри крупной суммы она приподнята. */
const raised = (sum: string) => sum.split(',').flatMap((part, i) => (i ? [<span key={i} className="comma">,</span>, part] : [part]));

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
          <Pen>{raised(lost)}<i className="tip-dollar" /></Pen>
        </span>
      </h1>
      <div className="what">
        <p className="print-says">Bad-trade detector for{'\u00a0'}Sui</p>
        <Button variant="primary" href="/check">Check a trade</Button>
      </div>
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
  return (
    <div className="land ti-page">
      <Writing as="header" className="top" answer="landing top" cssMs={400}>
        <Wordmark size={34} />
        <nav className="print-row" aria-label="For judges">
          <Link href={check} prefetch={false}>Demo</Link>
          <a href="https://github.com/nightloom-dev/thinice">Code</a>
        </nav>
      </Writing>
      <main>
        {/* Снимок записан с суммой: без неё не проходит tests/web/landing.test.tsx. */}
        <Hero lost={usd(putUsd - sumUsd!)} />
        <Asked source={`Real sums from ${day(coin.curve.stamp.at)}: ${symbol}, ${usd(putUsd)}`} href={check} />
      </main>
    </div>
  );
}
