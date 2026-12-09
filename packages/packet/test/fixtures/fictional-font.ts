import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fontBytes, type FontStyle, fontStyles } from '../../src/documents/fonts.ts';

const encodings = (text: string) => [
  Buffer.from(text, 'latin1'),
  Buffer.from(text, 'utf16le').swap16(),
];
const [liberation, fictionals] = [encodings('Liberation'), encodings('Fictionals')];

/**
 * Writes Liberation Sans renamed to the fictional family Fictionals Sans, which stands in for an
 * installed font such as Arial, as `<file>-<style>.ttf` files in the folder.
 */
export const writeFictionalFamily = async (
  directory: string,
  styles: FontStyle[] = fontStyles,
  file = 'Fictionals',
) => {
  const files = [];
  for (const style of styles) {
    const bytes = Buffer.from(await fontBytes(style));
    for (const [index, from] of liberation.entries())
      for (let at = bytes.indexOf(from); at >= 0; at = bytes.indexOf(from, at + 1))
        fictionals[index].copy(bytes, at);
    const path = join(directory, `${file}-${style}.ttf`);
    await writeFile(path, bytes);
    files.push({ path });
  }
  return files;
};
