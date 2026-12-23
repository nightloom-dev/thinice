import '../../../components/ink/ink.css';
import { Verdict } from '../../../components/ink/text';
import { TopBar } from '../../../components/top-bar';

export default function Loading() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main><Verdict title="This card" say="reading it" busy reason="Loading card…" /></main>
    </div>
  );
}
