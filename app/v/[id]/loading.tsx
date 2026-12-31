import { EmptySnapshot } from '../../../components/snapshot';
import { TopBar } from '../../../components/top-bar';

export default function Loading() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main><EmptySnapshot /></main>
    </div>
  );
}
