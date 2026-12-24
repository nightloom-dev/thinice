'use client';
// Панель всех страниц (docs/design/DESIGN.md «Рамка всех страниц»). Ставит её страница: app/layout.tsx защищён.
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { Button, Tabs } from '../ink/forms';
import { Wordmark } from '../ink/marks';
import { SmartInput } from '../smart-input';
import { News } from '../watch';

const SECTIONS = [
  { id: 'trade', label: 'Trade', href: '/check' },
  { id: 'wallet', label: 'Wallet', href: '/w' },
  { id: 'post', label: 'X post', href: '/post' },
  { id: 'agents', label: 'For agents', href: '/agents' },
];
/** Начало адреса → раздел: токен и карточка — это Trade, прошлая сделка — Wallet. */
const SECTION_OF: Record<string, string> = { check: 'trade', t: 'trade', v: 'trade', w: 'wallet', post: 'post', agents: 'agents' };

const NoWallet = () => <div className="connect"><Button size="sm" disabled>Connect wallet</Button></div>;
/**
 * Отдельным файлом: панель стоит и на app/error.tsx, и на app/not-found.tsx, а их Next подключает к каждой странице. Иначе
 * кошелёк грузил бы и лендинг. Файл не пришёл — кнопка остаётся выключенной: упасть здесь значит уронить и страницу ошибки.
 */
const WalletButton = dynamic(() => import('../swap').then((swap) => swap.WalletButton).catch(() => NoWallet), { loading: NoWallet });

/** `search={false}` — на /check: там своё поле, и на странице оно ровно одно. */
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
      <News />
    </>
  );
}
