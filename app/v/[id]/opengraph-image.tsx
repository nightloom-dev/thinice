import { cardPicture, tokenDrawing } from '../../../components/snapshot/image';
import { readCard } from '../../../lib/card.ts';

export const alt = 'THINICE verdict card';
export const size = { width: 1200, height: 675 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  // A storage failure must give a 500: "not found" would be false.
  const card = await readCard((await params).id);
  return card ? cardPicture(tokenDrawing(card)) : new Response('Card not found', { status: 404 });
}
