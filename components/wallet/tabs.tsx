'use client';
import type { ReactNode } from 'react';
import { Tabs } from '../ink/forms';
import { shortAddress } from '../ink/pen';
import { Blank } from '../ink/wait';
import { useNews } from '../watch';

export const TABS = { hand: 'In hand now', trades: 'How it trades', watching: 'Watching' };
export type Tab = keyof typeof TABS;

export const whose = (own: boolean) => (own ? 'Your wallet' : 'This wallet');

/** The watch list lives in this browser, so it is only for the user's own wallet. */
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
      {/* On a phone it is a line of its own: kept free while the browser restores the wallet or a trade is read. */}
      {address ? <span title={address}>Wallet {shortAddress(address)}</span>
        : own ? <span className="if-wallet">{'\u00a0'}</span> : <span>Wallet <Blank like="0x0000…0000" /></span>}
      {children}
    </Tabs>
  );
}
