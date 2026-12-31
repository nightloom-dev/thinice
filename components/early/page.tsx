import type { ReactNode } from 'react';
import { TopBar } from '../top-bar';
import { Sent } from './here';

/** A page that the browser can draw without the server. `at` is its address, the same for both. */
export const Page = ({ at, children }: { at: string; children: ReactNode }) => (
  <Sent at={at}>
    <div className="ti-page frame">
      <TopBar />
      <main>{children}</main>
    </div>
  </Sent>
);
