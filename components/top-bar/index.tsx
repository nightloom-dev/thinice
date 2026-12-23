'use client';
// Панель всех страниц (docs/design/DESIGN.md «Рамка всех страниц»). Ставит её страница: app/layout.tsx защищён.
import { usePathname } from 'next/navigation';
import { Tabs } from '../ink/forms';
import { Wordmark } from '../ink/marks';
import { SmartInput } from '../smart-input';
import { WalletButton } from '../swap';
import { News } from '../watch';
import './old.css'; // панель на страницах старого вида: уйдёт вместе с app/globals.css (ADR-0031)

const SECTIONS = [
  { id: 'trade', label: 'Trade', href: '/' },
  { id: 'wallet', label: 'Wallet', href: '/w' },
  { id: 'post', label: 'X post', href: '/post' },
  { id: 'agents', label: 'For agents', href: '/agents' },
];
/** Начало адреса → раздел: токен и карточка — это Trade, прошлая сделка — Wallet. */
const SECTION_OF: Record<string, string> = { '': 'trade', t: 'trade', v: 'trade', w: 'wallet', post: 'post', agents: 'agents' };

/** `search={false}` — на главной: там своё поле, и на странице оно ровно одно. */
export function TopBar({ search = true }: { search?: boolean }) {
  const page = usePathname().split('/')[1] ?? '';
  return (
    <>
      <header className="ti-topbar print-base">
        <div className="ti-topbar-in">
          <Wordmark href="/" />
          <Tabs items={SECTIONS} value={SECTION_OF[page] ?? ''} label="Sections" />
          {search && <SmartInput bar />}
          <WalletButton />
        </div>
      </header>
      {/* Карточка /v/… ещё в старом виде: стилей строки там нет. */}
      {page !== 'v' && <News />}
    </>
  );
}
