'use client';
import '../components/ink/ink.css';
import { Button } from '../components/ink/forms';
import { Verdict } from '../components/ink/text';
import { TopBar } from '../components/top-bar';

export default function ErrorPage() {
  return (
    <div className="ti-page frame">
      <TopBar />
      <main>
        <Verdict title="This page" say="did not open" reason="So we can’t say anything here. No number is better than a wrong one." />
        {/* Перезагрузка, а не reset(): она заново берёт и данные, и файлы страницы. */}
        <div className="btns after"><Button variant="primary" onClick={() => window.location.reload()}>Try again</Button></div>
      </main>
    </div>
  );
}
