import './globals.css'; // старый вид: уйдёт вместе с переносом экрана (ADR-0031)
import { Demo } from '../components/demo';
import { SmartInput } from '../components/smart-input';
import { TopBar } from '../components/top-bar';

export default function HomePage() {
  return (
    <>
      <TopBar search={false} />
      <main className="hello">
        <h1>How much comes back if you buy now?</h1>
        <SmartInput />
      </main>
      <Demo />
    </>
  );
}
