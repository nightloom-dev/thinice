import { readFileSync } from 'node:fs';

function open(file: string) {
  const data = new DataView(new Uint8Array(readFileSync(file)).buffer), u16 = (at: number) => data.getUint16(at), u32 = (at: number) => data.getUint32(at);
  const tables = new Map(Array.from({ length: u16(4) }, (_, i) => {
    const at = 12 + i * 16;
    return [String.fromCharCode(...[0, 1, 2, 3].map((j) => data.getUint8(at + j))), u32(at + 8)];
  }));
  return { data, u16, u32, tables };
}

/**
 * Where the baseline is in a line of height `line` for text of size `size`: from ascender and descender of the
 * hhea table, as in a browser.
 */
export function baseline(file: string, size: number, line: number) {
  const { data, u16, tables } = open(file), hhea = tables.get('hhea')!, em = u16(tables.get('head')! + 18);
  const [up, down] = [data.getInt16(hhea + 4), -data.getInt16(hhea + 6)].map((units) => (units! / em) * size) as [number, number];
  return (line - up - down) / 2 + up;
}

/** The number of a letter's drawing: cmap format 4. */
function glyphs(file: string, { u16, u32, tables }: ReturnType<typeof open>) {
  const cmap = tables.get('cmap')!;
  const map = Array.from({ length: u16(cmap + 2) }, (_, i) => cmap + u32(cmap + 8 + i * 8)).find((at) => u16(at) === 4)!;
  const segments = u16(map + 6) / 2, ends = map + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, offsets = deltas + segments * 2;
  return (code: number) => {
    const i = Array.from({ length: segments }, (_, s) => s).find((s) => u16(ends + s * 2) >= code)!, start = u16(starts + i * 2), offset = u16(offsets + i * 2);
    const id = code < start ? 0 : offset ? u16(offsets + i * 2 + offset + (code - start) * 2) : code;
    if (!id) throw new Error(`${file}: no glyph '${String.fromCharCode(code)}'`);
    return offset ? id : (id + u16(deltas + i * 2)) & 0xffff;
  };
}

/** The box around the ink of a letter in font units, y up: left, bottom, right, top. */
export function fontInk(file: string) {
  const font = open(file), { data, u16, u32, tables } = font, glyph = glyphs(file, font);
  const [head, loca, glyf] = ['head', 'loca', 'glyf'].map((name) => tables.get(name)!) as [number, number, number];
  return (char: string) => {
    const id = glyph(char.charCodeAt(0)), at = glyf + (u16(head + 50) ? u32(loca + id * 4) : u16(loca + id * 2) * 2);
    return [2, 4, 6, 8].map((by) => data.getInt16(at + by));
  };
}

/** Line width at size 1 from the tables of the font itself (hmtx): the tests have no canvas. */
export function fontWidth(file: string) {
  const font = open(file), { u16, tables } = font, glyph = glyphs(file, font);
  const [head, hhea, hmtx] = ['head', 'hhea', 'hmtx'].map((name) => tables.get(name)!) as [number, number, number];
  const advance = (id: number) => u16(hmtx + Math.min(id, u16(hhea + 34) - 1) * 4) / u16(head + 18);
  // A glyph is found by scanning the cmap segments, and the tests measure the same letters at hundreds of screen
  // widths.
  const widths = new Map<string, number>();
  const width = (c: string) => widths.get(c) ?? widths.set(c, advance(glyph(c.charCodeAt(0)))).get(c)!;
  return (text: string) => [...text].reduce((sum, c) => sum + width(c), 0);
}
