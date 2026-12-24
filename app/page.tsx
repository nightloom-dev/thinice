import { redirect } from 'next/navigation';

/** До лендинга (docs/design/DESIGN.md «Лендинг `/`») главной нет: сразу к вопросу. */
export default function HomePage() {
  redirect('/check');
}
