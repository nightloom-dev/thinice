import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { cardColors, SnapshotImage } from '../../../components/snapshot/image';
import { readCard } from '../../../lib/card.ts';

export const alt = 'THINICE verdict card';
export const size = { width: 1200, height: 675 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  // Отказ хранилища — исключение и 500: «не найдена» было бы неправдой.
  const card = await readCard((await params).id);
  if (!card) return new Response('Card not found', { status: 404 });
  // Цвета живут только в globals.css.
  return new ImageResponse(<SnapshotImage card={card} colors={cardColors(await readFile(join(process.cwd(), 'app/globals.css'), 'utf8'))} />, size);
}
