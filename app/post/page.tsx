// Раздел X post. Пока заголовок: поле поста и разбор обещаний — задача этого экрана (DESIGN.md «X post»).
import '../../components/ink/ink.css';
import { TopBar } from '../../components/top-bar';

export const metadata = { title: 'X post — THINICE' };

export default function PostPage() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <h1 className="print-title">Is what the post says true?</h1>
        <p className="print-lead">Paste the text of a post in the search above.</p>
      </main>
    </div>
  );
}
