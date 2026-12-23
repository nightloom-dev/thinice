import { cardPicture, tokenDrawing } from '../../../components/snapshot/image';
import { readCard } from '../../../lib/card.ts';

export const alt = 'THINICE verdict card';
export const size = { width: 1200, height: 675 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  // Отказ хранилища — исключение и 500: «не найдена» было бы неправдой.
  const card = await readCard((await params).id);
  return card ? cardPicture(tokenDrawing(card)) : new Response('Card not found', { status: 404 });
}
