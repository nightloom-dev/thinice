import '../../globals.css'; // старый вид: уйдёт вместе с переносом экрана (ADR-0031)
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { cache } from 'react';
import { Snapshot, summary, symbolOf } from '../../../components/snapshot';
import { readCard } from '../../../lib/card.ts';
import { TopBar } from '../../../components/top-bar';

interface Props { params: Promise<{ id: string }> }

// Метаданные и страница читают карточку одним запросом.
const load = cache((id: string) => readCard(id).then(
  (card) => ({ card }),
  () => ({ card: null, error: 'The card storage did not answer. Reload the page in a minute.' }),
));

// Адрес для поста и og:image — тот, по которому открыли страницу.
async function origin() {
  const head = await headers();
  return `${head.get('x-forwarded-proto') ?? 'https'}://${head.get('host')}`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { card } = await load((await params).id);
  // С loading.tsx ответ уже начат, 404 не поставить: пустую страницу прячем от поиска.
  if (!card) return { title: 'THINICE card', robots: { index: false } };
  return {
    metadataBase: new URL(await origin()),
    title: `${symbolOf(card)} on THINICE`,
    description: summary(card),
    twitter: { card: 'summary_large_image' },
  };
}

export default async function CardPage({ params }: Props) {
  const { id } = await params;
  return (
    <>
      <TopBar />
      <main className="page">
        <Snapshot {...await load(id)} url={`${await origin()}/v/${id}`} />
      </main>
    </>
  );
}
