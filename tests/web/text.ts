import { readFileSync } from 'node:fs';
import { token } from '../../e2e/mocks';
import type { Status, TokenResponse } from '../../src/contracts';

/**
 * Visible text of the markup: tags are replaced with a space, spaces are collapsed. `<wbr>` gives no space in a
 * browser either.
 */
export const text = (markup: string) => markup.replaceAll('<wbr/>', '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The caption "source · 2026-12-22 14:32 UTC". The screens do not have it: only events have a time, without a
 * source.
 */
export const SOURCE_LABEL = /·\s*\d{4}-\d\d-\d\d \d\d:\d\d UTC/;

/** The same without spaces in place of the tags: adjacent nodes are joined. */
export const gluedText = (markup: string) => markup.replace(/<[^>]+>/g, '');

/**
 * Token responses with every text that the rights check writes in lib/rights.ts, in place of Minting. The space
 * for them is measured with the real words.
 */
export function rightsAnswers(): TokenResponse[] {
  const { rights, ...rest } = token(), [mint, freeze, upgrade] = rights.checks;
  const found = [...readFileSync('lib/rights.ts', 'utf8').matchAll(/"(ok|warn|danger|unknown)", (["`])(.*?)\2/g)];
  if (found.length < 15) throw new Error('lib/rights.ts: check texts not found');
  return found.map(([, status, , words]) => {
    const detail = words!.replace('${holder}', 'the creator').replace('${pause}', '. Whether the issuer can also pause all transfers was not checked');
    return { ...rest, rights: { ...rights, checks: [{ ...mint, status: status as Status, detail }, freeze, upgrade] } };
  });
}
