// Раздел X post: вставленный текст поста и что из него подтверждают проверки (DESIGN.md «X post»).
import '../../components/ink/ink.css';
import { PostScreen } from '../../components/post';
import { TopBar } from '../../components/top-bar';

export const metadata = { title: 'X post — THINICE' };

export default function PostPage() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <h1 className="print-title">Is what the post says true?</h1>
        <p className="print-lead">We check each claim against the chain.</p>
        <PostScreen />
      </main>
    </div>
  );
}
