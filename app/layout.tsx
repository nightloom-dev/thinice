import '../components/ink/ink.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import { Early } from '../components/early';
import { knownWallet } from '../components/known-wallet';
import { Footer } from '../components/ui';

export const metadata: Metadata = {
  title: 'THINICE',
  description: 'See how much you get back before you buy.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // The CSS names them too late: the first lines would be drawn in another font and jump.
  for (const font of ['besley', 'nanum-pen']) preload(`/fonts/${font}.woff2`, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script>{knownWallet}</script>
        <Early>
          {children}
          <Footer />
        </Early>
      </body>
    </html>
  );
}
