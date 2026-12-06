import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const stripCssCommentsAndStrings = (source: string) =>
  // Blanks comments and quoted strings but keeps their newlines, so reported lines stay right.
  source.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (segment) =>
    segment.replace(/[^\n]/g, ' '),
  );

const stripJsComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, (segment) => segment.replace(/[^\n]/g, ' '));

const lineOf = (content: string, index: number | undefined) =>
  content.slice(0, index ?? 0).split('\n').length;

const checkUiDirectory = async (directory: string, requireAppStandards = false) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    const normalized = filename.replaceAll('\\', '/');
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') await checkUiDirectory(filename, requireAppStandards);
      continue;
    }
    if (requireAppStandards && entry.name.endsWith('.css')) {
      const content = stripCssCommentsAndStrings(await readFile(filename, 'utf8'));
      for (const match of content.matchAll(/[+~]\s*\*/g)) {
        violations.push(
          `${filename}:${lineOf(content, match.index)}: universal sibling selectors make Chrome restyle every following sibling's subtree on any insertion; use > :where(:not(:first-child)) or name the sibling`,
        );
      }
      for (const match of content.matchAll(/:root:has\(/g)) {
        violations.push(
          `${filename}:${lineOf(content, match.index)}: never use :root:has(...); use useRootFlag() / data-* attributes on documentElement instead`,
        );
      }
      for (const match of content.matchAll(/:has\([^)]*:empty\b/g)) {
        violations.push(
          `${filename}:${lineOf(content, match.index)}: never test :empty inside :has(); use :empty, sibling selectors, or createPresence()`,
        );
      }
      if (normalized.startsWith('packages/ui/src/styles/')) {
        for (const match of content.matchAll(/var\(--(?:muted-foreground|foreground)\)/g)) {
          violations.push(
            `${filename}:${lineOf(content, match.index)}: use house ink CSS tokens (--ink, --ink-soft, --muted) in packages/ui/src/styles/ instead of shadcn --foreground/--muted-foreground vars`,
          );
        }
      }
      continue;
    }
    if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
    const raw = await readFile(filename, 'utf8');
    const code = stripJsComments(raw);
    if (requireAppStandards) {
      for (const match of code.matchAll(
        /\bdocument\.(?:documentElement|body)\.style\.setProperty\(/g,
      )) {
        violations.push(
          `${filename}:${lineOf(code, match.index)}: set runtime CSS custom properties on the reading element, never documentElement or body`,
        );
      }
      if (normalized.startsWith('packages/ui/src/HomePage/')) {
        for (const match of code.matchAll(/['"`]\/api\//g)) {
          violations.push(
            `${filename}:${lineOf(code, match.index)}: HomePage must route mutations through WorkspaceStore/deskAction rather than calling /api/ paths directly`,
          );
        }
      }
    }
    if (entry.name.endsWith('.tsx')) {
      components += 1;
      const lines = raw.trimEnd().split('\n').length;
      if (lines > maximumLines) violations.push(`${filename}: ${lines} lines`);
      for (const match of code.matchAll(/\basChild\b/g)) {
        violations.push(
          `${filename}:${lineOf(code, match.index)}: Base UI primitives use the render prop instead of asChild`,
        );
      }
      for (const match of code.matchAll(/\bgroup-has-/g)) {
        violations.push(
          `${filename}:${lineOf(code, match.index)}: never use group-has-* ancestor :has() variants; use createPresence() / data-* attributes instead`,
        );
      }
      if (requireAppStandards) {
        for (const match of code.matchAll(/<\/?(?:details|summary)\b/g)) {
          violations.push(
            `${filename}:${lineOf(code, match.index)}: use shared Accordion/AccordionSection or Collapsible controls instead of native details/summary`,
          );
        }
        for (const match of code.matchAll(/<select\b/g)) {
          violations.push(
            `${filename}:${lineOf(code, match.index)}: use the shared @pitchcrew/design-system/select component instead of native <select>`,
          );
        }
        if (normalized.startsWith('packages/ui/src/HomePage/')) {
          for (const match of code.matchAll(/\bTier\s+(?:[1-5]\b|\$\{)/g)) {
            violations.push(
              `${filename}:${lineOf(code, match.index)}: reuse tierCaptions from HomePage/constants.ts instead of hardcoded "Tier N" UI strings`,
            );
          }
        }
      }
    }
  }
};

const checkProductionBackend = async (directory: string) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    const normalized = filename.replaceAll('\\', '/');
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') await checkProductionBackend(filename);
      continue;
    }
    if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
    const code = stripJsComments(await readFile(filename, 'utf8'));
    if (normalized !== 'packages/board/src/board/lifecycle.ts') {
      for (const match of code.matchAll(/lifecycleMode\s*=\s*['"]off['"]/g)) {
        violations.push(
          `${filename}:${lineOf(code, match.index)}: production code must never disable lifecycle checks (lifecycleMode = 'off')`,
        );
      }
    }
    if (normalized.startsWith('packages/orchestrator/src/')) {
      for (const match of code.matchAll(
        /(?:^|\n)\s*import\s+(?!type\b)[^;\n]*\bfrom\s+['"](?:vite|@fastify\/middie)['"]/g,
      )) {
        violations.push(
          `${filename}:${lineOf(code, match.index)}: load vite and @fastify/middie dynamically in development mode only; installers omit dev dependencies`,
        );
      }
    }
    if (
      normalized.startsWith('packages/orchestrator/src/') ||
      normalized.startsWith('packages/mcp/src/')
    ) {
      for (const match of code.matchAll(/\.listen\(([^)\n]+)\)/g)) {
        const args = match[1]!;
        if (!args.includes("'127.0.0.1'") && !args.includes('"127.0.0.1"')) {
          violations.push(
            `${filename}:${lineOf(code, match.index)}: server listeners must bind explicitly to '127.0.0.1'`,
          );
        }
      }
    }
  }
};

const checkTests = async (directory: string) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory()) {
      await checkTests(filename);
      continue;
    }
    if (!entry.name.endsWith('.test.ts') && !entry.name.endsWith('.test.tsx')) continue;
    const code = stripJsComments(await readFile(filename, 'utf8'));
    for (const match of code.matchAll(/\.listen\(\s*4417\b/g)) {
      violations.push(
        `${filename}:${lineOf(code, match.index)}: never hard-code listening port 4417 in tests; use setup() or reservePort()`,
      );
    }
  }
};

const maximumLines = 100;
const violations: string[] = [];
let components = 0;

await checkUiDirectory('packages/design-system/src', true);
await checkUiDirectory('packages/ui/src', true);
await checkUiDirectory('packages/landing/src');
for (const pkg of await readdir('packages', { withFileTypes: true })) {
  if (!pkg.isDirectory()) continue;
  const src = join('packages', pkg.name, 'src');
  await checkProductionBackend(src).catch(() => {});
  const tests = join('packages', pkg.name, 'test');
  await checkTests(tests).catch(() => {});
}

if (violations.length) {
  console.error(
    `Code standards failed (maximum ${maximumLines} lines; shared controls, CSS/a11y/lifecycle/loopback invariants required):\n${violations.join('\n')}`,
  );
  process.exitCode = 1;
} else {
  console.log(
    `Checked ${components} component files and backend/test invariants: all standards passed.`,
  );
}
