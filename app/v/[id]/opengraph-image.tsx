import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { headers } from 'next/headers';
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
  // Цвета живут только в globals.css, шрифт — файлы из public/: next/og woff2 не читает.
  const file = (path: string) => readFile(join(process.cwd(), path));
  const [css, medium, bold] = await Promise.all([
    file('app/globals.css'), file('public/fonts/geologica-500.ttf'), file('public/fonts/geologica-800.ttf'),
  ]);
  return new ImageResponse(
    // Адрес сайта на картинке — тот, по которому её открыли.
    <SnapshotImage card={card} colors={cardColors(css.toString())} site={(await headers()).get('host') ?? undefined} />,
    { ...size, fonts: [{ name: 'Geologica', data: medium, weight: 500 }, { name: 'Geologica', data: bold, weight: 800 }] },
  );
}
