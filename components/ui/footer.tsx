'use client';
// Подвал (docs/design/DESIGN.md «Подвал»). app/layout.tsx ставит его после каждой страницы, есть ли он на ней — решает адрес.
import './footer.css';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '../ink/forms';
import { Pen } from '../ink/marks';
import { cx } from '../ink/pen.ts';
import { Writing } from '../ink/writing';

/** Лендинг, политика и карточка. Точно до конца адреса: «не найдено» сервер рисует заранее, без адреса, и подвала там нет. */
const withFooter = /^\/(privacy|v\/[^/]+)?$/;

const groups: [title: string, links: [name: string, href: string][]][] = [
  ['Product', [['Trade', '/check'], ['Wallet', '/w'], ['X posts', '/post']]],
  ['Developers', [['API and MCP', '/agents'], ['Source code', 'https://github.com/nightloom-dev/thinice']]],
];

export function Footer() {
  const path = usePathname();
  if (!withFooter.test(path)) return null;
  return (
    // Края — как у страницы над ним: лендинг во всю ширину окна, остальные — в рамке.
    <footer className={cx('foot ti-page', path !== '/' && 'frame')}>
      <div className="foot-main">
        <Writing className="foot-brand" answer="footer" whenSeen>
          <p className="print-lead">Print is what they tell you. <Pen size="value">pen is what is true</Pen></p>
          <Button variant="primary" href="/check" prefetch={false}>Check a trade</Button>
        </Writing>
        <nav className="print-row" aria-label="Footer">
          {groups.map(([title, links]) => (
            <div key={title}>
              <h2>{title}</h2>
              <ul>{links.map(([name, href]) => <li key={name}><Link href={href} prefetch={false}>{name}</Link></li>)}</ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="foot-bar">
        <p>© 2026 THINICE</p>
        <p><Link href="/privacy" prefetch={false}>Privacy</Link></p>
        <p>Made for <a href="https://hackathon.lofitheyeti.com">CLAY Hackathon III</a></p>
        <p>Not an official Lofi product. Not financial advice.</p>
        <p>Market data by <a href="https://www.geckoterminal.com">GeckoTerminal</a></p>
        {/* «#top» — начало документа: браузер прыгает туда сам, без скрипта и плавной прокрутки. Элемента с таким id быть не должно. */}
        <p className="foot-up"><a href="#top">Back to top</a></p>
      </div>
    </footer>
  );
}
