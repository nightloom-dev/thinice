import type { Metadata } from 'next';
import Link from 'next/link';
import { TopBar } from '../../components/top-bar';

export const metadata: Metadata = { title: 'Privacy — THINICE' };

export default function PrivacyPage() {
  return (
    <>
      <TopBar />
      <main className="page">
        <h1>Privacy</h1>
        <p>Text you paste may be sent to Anthropic to be read by its AI model. Anthropic keeps it for 30 days.</p>
        <p>A verdict card is stored for 90 days.</p>
        <p>A wallet address you enter is looked up on the public Sui network.</p>
        <p>There are no accounts, and we never ask for private keys.</p>
        <p>Your IP address is used only to limit request rates and is kept for 60 seconds.</p>
        <Link href="/">Back to THINICE</Link>
      </main>
    </>
  );
}
