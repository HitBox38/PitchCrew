import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const checkDirectory = async (directory: string, requireSharedDisclosures = false) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') await checkDirectory(filename, requireSharedDisclosures);
    } else if (requireSharedDisclosures && entry.name.endsWith('.css')) {
      // Blanks comments and quoted strings but keeps their newlines, so reported lines stay right.
      const content = (await readFile(filename, 'utf8')).replace(
        /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
        (comment) => comment.replace(/[^\n]/g, ' '),
      );
      for (const match of content.matchAll(/[+~]\s*\*/g)) {
        const line = content.slice(0, match.index).split('\n').length;
        violations.push(
          `${filename}:${line}: universal sibling selectors make Chrome restyle every following sibling's subtree on any insertion; use > :where(:not(:first-child)) or name the sibling`,
        );
      }
    } else if (entry.name.endsWith('.tsx')) {
      components += 1;
      const content = await readFile(filename, 'utf8');
      const lines = content.trimEnd().split('\n').length;
      if (lines > maximumLines) violations.push(`${filename}: ${lines} lines`);
      if (requireSharedDisclosures) {
        for (const match of content.matchAll(/<\/?(?:details|summary)\b/g)) {
          const line = content.slice(0, match.index).split('\n').length;
          violations.push(
            `${filename}:${line}: use shared Accordion/AccordionSection or Collapsible controls instead of native details/summary`,
          );
        }
      }
    }
  }
};

const maximumLines = 100;
const violations: string[] = [];
let components = 0;

await checkDirectory('packages/design-system/src', true);
await checkDirectory('packages/ui/src', true);
await checkDirectory('packages/landing/src');
if (violations.length) {
  console.error(
    `Component standards failed (maximum ${maximumLines} lines; shared app disclosure controls and no universal sibling selectors required):\n${violations.join('\n')}`,
  );
  process.exitCode = 1;
} else {
  console.log(
    `Checked ${components} component files: line limits, shared app disclosure controls and sibling selectors passed.`,
  );
}
