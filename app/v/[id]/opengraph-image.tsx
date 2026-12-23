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
  // Пути — литералами в каждом вызове: путь из переменной заставляет next build тащить в функцию весь проект.
  const [css, medium, bold] = await Promise.all([
    readFile(join(process.cwd(), 'app/globals.css'), 'utf8'),
    readFile(join(process.cwd(), 'public/fonts/geologica-500.ttf')),
    readFile(join(process.cwd(), 'public/fonts/geologica-800.ttf')),
  ]);
  return new ImageResponse(
    // Адрес сайта на картинке — тот, по которому её открыли.
    <SnapshotImage card={card} colors={cardColors(css)} site={(await headers()).get('host') ?? undefined} />,
    { ...size, fonts: [{ name: 'Geologica', data: medium, weight: 500 }, { name: 'Geologica', data: bold, weight: 800 }] },
  );
}
