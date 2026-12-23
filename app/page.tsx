import { SmartInput } from '../components/smart-input';
import { TopBar } from '../components/top-bar';

export default function HomePage() {
  return (
    <>
      <TopBar search={false} />
      <main className="page">
        <h1>THINICE</h1>
        <p>See how much you get back before you buy.</p>
        <SmartInput />
      </main>
    </>
  );
}
