import '../components/ink/ink.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Early } from '../components/early';
import { Footer } from '../components/ui';

export const metadata: Metadata = {
  title: 'THINICE',
  description: 'See how much you get back before you buy.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Early>
          {children}
          <Footer />
        </Early>
      </body>
    </html>
  );
}
