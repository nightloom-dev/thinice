// Раздел X post: вставленный текст поста и что из него подтверждают проверки (DESIGN.md «X post»).
import { PostScreen } from '../../components/post';
import { TopBar } from '../../components/top-bar';

export const metadata = { title: 'X post — THINICE' };

export default function PostPage() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <PostScreen />
      </main>
    </div>
  );
}
