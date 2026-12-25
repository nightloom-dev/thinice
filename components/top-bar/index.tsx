'use client';
// Панель всех страниц (docs/design/DESIGN.md «Рамка всех страниц»). Ставит её страница: app/layout.tsx защищён.
import dynamic from 'next/dynamic';
import { Wordmark } from '../ink/marks';
import { News } from '../watch';
import { Find } from './find';
import { Purse } from './purse';

const NoWallet = () => <Purse />;
/**
 * Отдельным файлом: панель стоит и на app/error.tsx, и на app/not-found.tsx, а их Next подключает к каждой странице. Иначе
 * кошелёк грузил бы и лендинг. Файл не пришёл — кнопка подключения остаётся выключенной: упасть здесь значит уронить и страницу ошибки.
 */
const WalletMenu = dynamic(() => import('../swap').then((swap) => swap.WalletMenu).catch(() => NoWallet), { loading: NoWallet });

/** `search={false}` — на /check: там своё поле, и на странице оно ровно одно. */
export function TopBar({ search = true }: { search?: boolean }) {
  return (
    <>
      <header className="ti-topbar print-base">
        <Wordmark href="/" />
        {search && <Find />}
        <WalletMenu />
      </header>
      <News />
    </>
  );
}
