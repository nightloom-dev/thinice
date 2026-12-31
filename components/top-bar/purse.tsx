'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { WALLET_PERIODS_DAYS } from '../../lib/thresholds';
import { Button, Triangle } from '../ink/forms';
import { count, cx, inPen, shortAddress } from '../ink/pen';
import { type Answer, handOf, loadWallet, within } from '../wallet/report';
import { useNews } from '../watch';
import { useCoins } from '../watch/store';
import { useAway } from './use-away';

const pen = (words: string | number) => <span className="ti-pen">{inPen(words)}</span>;
const soft = (words: string) => <span className="soft">{words}</span>;

function coins(answer: Answer) {
  const hand = handOf(answer);
  if (!hand) return soft(answer.error ? 'not checked' : 'checking');
  return hand.positions.length ? pen(hand.handUsd) : soft(hand.unpriced.length ? 'not checked' : 'no coins');
}

function habits({ report, error }: Answer) {
  if (!report) return soft(error ? 'not checked' : 'checking');
  const { diagnoses, trades, pricesMissing, stamp } = report;
  const recent = within(stamp, WALLET_PERIODS_DAYS[1]);
  const wrong = diagnoses.filter(recent).length;
  if (wrong) return pen(count(wrong, 'mistake'));
  const partly = trades ? trades.filter(recent).some(({ checked }) => !checked) : pricesMissing > 0;
  return soft(partly ? 'not fully checked' : 'no mistakes');
}

interface Props {
  address?: string;
  /** missing until the wallet code has loaded */
  connect?: ReactNode;
  onDisconnect?: () => void;
}
export function Purse({ address, connect = <Button variant="primary" disabled>Connect wallet</Button>, onDisconnect }: Props) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<Answer & { of?: string }>({});
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const watching = (useCoins() ?? []).filter(({ on }) => on).length;
  const news = useNews();
  useAway(box, open, () => setOpen(false));
  useEffect(() => () => setOpen(false), [path]);
  // The pressed button is gone after connecting or disconnecting: return the focus.
  useEffect(() => {
    if (!open) return;
    setOpen(false);
    button.current?.focus();
  }, [address]);
  // The report is expensive: requested only when the menu opens.
  useEffect(() => {
    if (!open || !address || (answer.of === address && !answer.error)) return;
    setAnswer({ of: address });
    void loadWallet(address, (next) => setAnswer((last) => (last.of === address ? { ...next(last), of: address } : last)));
  }, [open, address]);

  const tab = open && new URLSearchParams(window.location.search).get('tab');
  const here = tab ? `${path}?tab=${tab}` : path;
  const row = (href: string, label: string, note?: ReactNode) => (
    <li><Link href={href} prefetch={false} aria-current={href === here ? 'page' : undefined}><span>{label}</span>{note}</Link></li>
  );
  const known = answer.of === address ? answer : {};
  const listed = watching > 0 && (news ? pen(`${news} new`) : soft(count(watching, 'coin')));
  return (
    <div
      ref={box} className={cx('purse', open && 'is-on', address && path === '/w' && 'is-here')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        type="button" ref={button} className="p-btn" aria-expanded={open} aria-controls="purse-list"
        aria-label={address ? `Wallet ${shortAddress(address)}, all pages` : 'Wallet and all pages'} onClick={() => setOpen(!open)}
      >
        <svg className="g-purse" viewBox="0 0 28 24" aria-hidden="true"><path d="M2 6.5V22H26V6.5zM2 6.5L21 2V6.5M26 11.5H18.5V17H26" /></svg>
        <span className="p-text">{address ? shortAddress(address) : 'Wallet'}</span>
        <Triangle />
      </button>
      {news > 0 && !open && <span className="p-new ti-pen">{news} new</span>}
      <div className="p-list" id="purse-list" hidden={!open} onClick={(event) => { if ((event.target as Element).closest('a')) setOpen(false); }}>
        {address ? (
          <ul>
            {row('/w', 'In hand now', coins(known))}
            {row('/w?tab=trades', 'How it trades', habits(known))}
            {row('/w?tab=watching', 'Watching', listed)}
          </ul>
        ) : (
          <>
            <div className="p-in">{connect}<p>See what your coins bring back.</p></div>
            {listed && <ul>{row('/w?tab=watching', 'Watching', listed)}</ul>}
          </>
        )}
        <ul>
          {row('/post', 'X post', address && soft('Check someone’s call'))}
          {row('/agents', 'For agents', address && soft('API and MCP'))}
        </ul>
        {address && <p className="p-foot"><span title={address}>{shortAddress(address)}</span><button type="button" className="text" onClick={onDisconnect}>Disconnect</button></p>}
      </div>
    </div>
  );
}
