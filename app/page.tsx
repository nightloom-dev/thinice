import '../components/ink/ink.css';
import { Demo } from '../components/demo';
import { SmartInput } from '../components/smart-input';
import { TopBar } from '../components/top-bar';

export default function HomePage() {
  return (
    <div className="ti-page frame">
      <TopBar search={false} />
      <main>
        <h1 className="print-title">How much comes back if you buy now?</h1>
        <SmartInput />
        <Demo />
      </main>
    </div>
  );
}
