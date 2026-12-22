import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { SnapshotImage } from '../../../components/snapshot/image';
import { readCard } from '../../../lib/card.ts';

export const alt = 'THINICE verdict card';
export const size = { width: 1200, height: 675 };
export const contentType = 'image/png';

/** Цвета живут только в globals.css, а next/og таблицы стилей не читает: достаём переменные из файла. */
async function colors() {
  const css = await readFile(join(process.cwd(), 'app/globals.css'), 'utf8');
  return Object.fromEntries([...css.matchAll(/(--[\w-]+): (#[\da-f]{6});/g)].map(([, name, hex]) => [name, hex]));
}

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  // Отказ хранилища — исключение и 500: «не найдена» было бы неправдой.
  const card = await readCard((await params).id);
  if (!card) return new Response('Card not found', { status: 404 });
  return new ImageResponse(<SnapshotImage card={card} colors={await colors()} />, size);
}
