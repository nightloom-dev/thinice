// The numbers come from a recorded snapshot. Stroke times are in landing.css: the server's HTML writes
// the first screen before any script runs.
import './landing.css';
import { Button } from '../ink/forms';
import { Pen, Wordmark } from '../ink/marks';
import { Writing } from '../ink/writing';
import { usd } from '../ui';
import { Anyway } from './anyway';
import { Crash } from './crash';
import { Fall, Raised } from './fall';
import { coins, fall, putUsd, rows } from './model';
import { Rich } from './rich';
import { Shill } from './shill';
import { Who } from './who';

const what = 'now';

function Hero({ lost, atMost }: { lost: string; atMost?: boolean }) {
  return (
    <Writing as="section" className="hero" answer="landing hero" cssMs={1500}>
      <h1>
        <span className="ti-sr">Buy {what}, bye {atMost && 'over '}{lost}</span>
        <span className="bye" aria-hidden="true">
          <span>Buy</span>
          <span>{what}</span>
          <Pen>bye</Pen>
          {/* The line falls from .tip-dollar, the last stroke of "$". With a bound there is no fall. */}
          <Pen>{atMost ? <><small>over </small><b><Raised>{lost}</Raised></b></> : <Raised>{lost}</Raised>}<i className="tip-dollar" /></Pen>
        </span>
      </h1>
      <p className="what print-says">Bad-trade detector for{'\u00a0'}Sui</p>
    </Writing>
  );
}

export function Landing() {
  const coin = coins[0]!;
  const { sumUsd, atMost } = rows([coin], putUsd)[0]!;
  const { steps } = fall(coin, putUsd);
  // tests/web/landing.test.tsx fails without this amount in the snapshot.
  const hero = <Hero lost={usd(putUsd - sumUsd!)} atMost={atMost} />;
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
        {steps.length ? <Fall putUsd={putUsd} steps={steps}>{hero}</Fall> : hero}
        <Crash />
        <Anyway />
        <Rich />
        <Shill />
        <Who />
        <div className="last">
          <Button variant="primary" href="/check">Check a trade</Button>
        </div>
      </main>
    </div>
  );
}
