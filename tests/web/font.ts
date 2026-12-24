import { readFileSync } from 'node:fs';

/** Ширина строки размером 1 по таблицам самого шрифта (cmap формата 4 и hmtx): в тестах нет canvas. */
export function fontWidth(file: string) {
  const data = new DataView(new Uint8Array(readFileSync(file)).buffer), u16 = (at: number) => data.getUint16(at), u32 = (at: number) => data.getUint32(at);
  const tables = new Map(Array.from({ length: u16(4) }, (_, i) => {
    const at = 12 + i * 16;
    return [String.fromCharCode(...[0, 1, 2, 3].map((j) => data.getUint8(at + j))), u32(at + 8)];
  }));
  const [head, hhea, hmtx, cmap] = ['head', 'hhea', 'hmtx', 'cmap'].map((name) => tables.get(name)!) as [number, number, number, number];
  const map = Array.from({ length: u16(cmap + 2) }, (_, i) => cmap + u32(cmap + 8 + i * 8)).find((at) => u16(at) === 4)!;
  const segments = u16(map + 6) / 2, ends = map + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, offsets = deltas + segments * 2;
  const glyph = (code: number) => {
    const i = Array.from({ length: segments }, (_, s) => s).find((s) => u16(ends + s * 2) >= code)!, start = u16(starts + i * 2), offset = u16(offsets + i * 2);
    const id = code < start ? 0 : offset ? u16(offsets + i * 2 + offset + (code - start) * 2) : code;
    if (!id) throw new Error(`${file}: нет знака «${String.fromCharCode(code)}»`);
    return offset ? id : (id + u16(deltas + i * 2)) & 0xffff;
  };
  const advance = (id: number) => u16(hmtx + Math.min(id, u16(hhea + 34) - 1) * 4) / u16(head + 18);
  return (text: string) => [...text].reduce((sum, c) => sum + advance(glyph(c.charCodeAt(0))), 0);
}
