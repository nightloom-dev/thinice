import '../components/ink/ink.css';
import { Lost } from '../components/lost';
import { TopBar } from '../components/top-bar';

export default function NotFound() {
  return (
    <div className="ti-page frame">
      <TopBar search={false} />
      <main><Lost /></main>
    </div>
  );
}
