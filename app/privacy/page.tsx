import '../../components/ink/ink.css';
import type { Metadata } from 'next';
import { Button } from '../../components/ink/forms';
import { TopBar } from '../../components/top-bar';

export const metadata: Metadata = { title: 'Privacy — THINICE' };

export default function PrivacyPage() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main className="policy print-text">
        <h1 className="print-title">Privacy</h1>
        <p>Text you paste may be sent to Anthropic to be read by its AI model. Anthropic keeps it for 30 days.</p>
        <p>A verdict card is stored for 90 days.</p>
        <p>A wallet address you enter is looked up on the public Sui network.</p>
        <p>Coins you watch, and what you paid for coins you bought here, are kept only in this browser.</p>
        <p>There are no accounts, and we never ask for private keys.</p>
        <p>We use your IP address only to limit request rates and keep it for 60 seconds.</p>
        <p>Our pages load Slush wallet data from the Slush server (api.slush.app), so Slush sees your IP address.</p>
        <Button variant="text" href="/">Back to THINICE</Button>
      </main>
    </div>
  );
}
