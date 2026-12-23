import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { cache } from 'react';
import { Snapshot, summary, symbolOf } from '../../../components/snapshot';
import { readCard } from '../../../lib/card.ts';
import { TopBar } from '../../../components/top-bar';

interface Props { params: Promise<{ id: string }> }

const load = cache((id: string) => readCard(id).then(
  (card) => ({ card }),
  () => ({ card: null, error: 'The card storage did not answer. Reload the page in a minute.' }),
));

async function origin() {
  const head = await headers();
  return `${head.get('x-forwarded-proto') ?? 'https'}://${head.get('host')}`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { card } = await load((await params).id);
  // With loading.tsx the response has already started, so a 404 is not possible: hide the page from search.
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
    <div className="ti-page frame">
      <TopBar />
      <main><Snapshot {...await load(id)} url={`${await origin()}/v/${id}`} /></main>
    </div>
  );
}
