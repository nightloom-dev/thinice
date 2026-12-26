import { readFileSync } from 'node:fs';
import { token } from '../../e2e/mocks';
import type { Status, TokenResponse } from '../../src/contracts';

/** Видимый текст разметки: теги заменены пробелом, пробелы схлопнуты. `<wbr>` пробела не даёт и в браузере. */
export const text = (markup: string) => markup.replaceAll('<wbr/>', '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Подпись «источник · 2026-12-22 14:32 UTC». На экранах её нет: время пишем только у событий, без источника. */
export const SOURCE_LABEL = /·\s*\d{4}-\d\d-\d\d \d\d:\d\d UTC/;

/** То же без пробелов на месте тегов: соседние узлы склеены. */
export const gluedText = (markup: string) => markup.replace(/<[^>]+>/g, '');

/** Ответы о монете с каждым текстом, который проверка прав пишет в lib/rights.ts, — на месте Minting. Место под них меряем по настоящим словам. */
export function rightsAnswers(): TokenResponse[] {
  const { rights, ...rest } = token(), [mint, freeze, upgrade] = rights.checks;
  const found = [...readFileSync('lib/rights.ts', 'utf8').matchAll(/"(ok|warn|danger|unknown)", (["`])(.*?)\2/g)];
  if (found.length < 15) throw new Error('lib/rights.ts: тексты проверок не найдены');
  return found.map(([, status, , words]) => {
    const detail = words!.replace('${holder}', 'the creator').replace('${pause}', '. Whether the issuer can also pause all transfers was not checked');
    return { ...rest, rights: { ...rights, checks: [{ ...mint, status: status as Status, detail }, freeze, upgrade] } };
  });
}
