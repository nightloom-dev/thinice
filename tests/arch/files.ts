import { readdirSync, readFileSync } from 'node:fs';

/** Code files in the directories: [path, text]. */
export function sources(...dirs: string[]): [string, string][] {
  return dirs.flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f): [string, string] => [`${dir}/${f}`, readFileSync(`${dir}/${f}`, 'utf8')]),
  );
}
