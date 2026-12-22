/** Видимый текст разметки: теги заменены пробелом, пробелы схлопнуты. */
export const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** То же без пробелов на месте тегов: соседние узлы склеены. */
export const gluedText = (markup: string) => markup.replace(/<[^>]+>/g, '');
