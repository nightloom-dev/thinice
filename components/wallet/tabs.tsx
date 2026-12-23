'use client';
// Вкладки кошелька: на его страницах и над разбором его прошлой сделки.
import type { ReactNode } from 'react';
import { Tabs } from '../ink/forms';
import { shortAddress } from '../ink/pen';
import { useNews } from '../watch';

export const TABS = { hand: 'In hand now', trades: 'How it trades', watching: 'Watching' };
export type Tab = keyof typeof TABS;

/** Свой кошелёк или чужой: чужой своим не называем. */
export const whose = (own: boolean) => (own ? 'Your wallet' : 'This wallet');

/** `base` — страница кошелька: `/w` или `/w/<адрес>`. Watching — только у своего: список лежит в этом браузере. */
export function WalletTabs({ value, own, base, address, children }: {
  value: Tab; own: boolean; base: string; address?: string; children?: ReactNode;
}) {
  const news = useNews();
  const items = [
    { id: 'hand', label: TABS.hand, href: base },
    { id: 'trades', label: TABS.trades, href: `${base}?tab=trades` },
    ...(own ? [{ id: 'watching', label: TABS.watching, href: `${base}?tab=watching`, news }] : []),
  ];
  return (
    <Tabs items={items} value={value} label={whose(own)} line>
      {address && <span title={address}>Wallet {shortAddress(address)}</span>}
      {children}
    </Tabs>
  );
}
