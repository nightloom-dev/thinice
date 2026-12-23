'use client';
// Верхняя панель (docs/design/DESIGN.md). Ставит её страница: app/layout.tsx защищён.
import Link from 'next/link';
import { SmartInput } from '../smart-input';
import { WalletButton } from '../swap';

/** `search={false}` — на главной: там своя строка, и на странице ровно одно поле. */
export function TopBar({ search = true }: { search?: boolean }) {
  return (
    <header className="top">
      <Link className="logo" href="/" aria-label="THINICE, home">
        <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
          <path d="M13 1l10.4 6v12L13 25 2.6 19V7z" fill="currentColor" />
          <path d="M13 1l-2.2 7.2 4 3.4-4.6 4.8L13 25" fill="none" stroke="var(--bg)" strokeWidth="2" />
        </svg>
        <b>THINICE</b>
      </Link>
      {search && <SmartInput bar />}
      <nav>
        {/* Без prefetch: страницы /agents ещё нет, и запрос за ней не даёт сети затихнуть (e2e AC-4). */}
        <Link href="/agents" prefetch={false}>For agents</Link>
        <WalletButton />
      </nav>
    </header>
  );
}
