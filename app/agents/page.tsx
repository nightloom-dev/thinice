import '../../components/ink/ink.css';
import type { Metadata } from 'next';
import { Agents } from '../../components/agents';
import { TopBar } from '../../components/top-bar';

export const metadata: Metadata = { title: 'For agents — THINICE' };

export default function AgentsPage() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <Agents />
    </div>
  );
}
