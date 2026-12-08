import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Server code runs under React's `react-server` condition, where client-only packages have no hooks
 * (swr's server build has no `useSWR`), so `next build` fails when a server module imports one,
 * even through a plain-data helper. This walks the imports from every server entry, stops at each
 * `'use client'` boundary, and fails on a client-only package, naming the import chain. Keep a
 * module's hooks in its own `use-*.ts` (or `hooks.ts`) file, apart from the data and checks.
 */
const SRC = resolve(__dirname, '..');
const APP = join(SRC, 'app');
const CLIENT_ONLY_PACKAGES = [/^swr(\/|$)/];
const SERVER_FILES =
  /^(route|page|layout|template|not-found|default|opengraph-image|twitter-image|icon|sitemap|robots|manifest)\.tsx?$/;

const read = (file: string) => readFileSync(file, 'utf8');
/** Whether the file opens with `'use client'`, after any leading comments. A loop, not a regex, so no input can backtrack. */
function isClient(source: string) {
  let rest = source.trimStart();
  for (;;) {
    if (rest.startsWith('//')) {
      const end = rest.indexOf('\n');
      rest = end === -1 ? '' : rest.slice(end + 1).trimStart();
    } else if (rest.startsWith('/*')) {
      const end = rest.indexOf('*/');
      rest = end === -1 ? '' : rest.slice(end + 2).trimStart();
    } else break;
  }
  return rest.startsWith("'use client'") || rest.startsWith('"use client"');
}

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

/** Runtime imports only: `import type` and `export type` are erased, so they never reach the server bundle. */
function importsOf(source: string) {
  const specifiers: string[] = [];
  const pattern = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) if (!match[1]) specifiers.push(match[2]);
  return specifiers;
}

function resolveLocal(from: string, specifier: string) {
  const base = specifier.startsWith('@/')
    ? join(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')])
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  return null;
}

function serverEntries() {
  const appEntries = walk(APP).filter((file) => SERVER_FILES.test(file.split('/').pop()!) && !isClient(read(file)));
  const marked = walk(SRC).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && /import\s+['"]server-only['"]/.test(read(file))
  );
  const root = ['proxy.ts', 'instrumentation.ts'].map((name) => join(SRC, name)).filter(existsSync);
  return [...new Set([...appEntries, ...marked, ...root])];
}

function clientOnlyReaches() {
  const problems: string[] = [];
  const parent = new Map<string, string | null>();
  const queue = serverEntries();
  for (const entry of queue) parent.set(entry, null);
  const chain = (file: string) => {
    const steps: string[] = [];
    for (let at: string | null | undefined = file; at; at = parent.get(at)) steps.unshift(relative(SRC, at));
    return steps.join(' → ');
  };
  while (queue.length) {
    const file = queue.shift()!;
    const source = read(file);
    if (isClient(source)) continue;
    for (const specifier of importsOf(source)) {
      if (CLIENT_ONLY_PACKAGES.some((pattern) => pattern.test(specifier))) {
        problems.push(`${chain(file)} imports '${specifier}'`);
        continue;
      }
      const next = resolveLocal(file, specifier);
      if (next && !parent.has(next)) {
        parent.set(next, file);
        queue.push(next);
      }
    }
  }
  return problems;
}

describe('server module graph', () => {
  it('finds the server entries', () => {
    expect(serverEntries().length).toBeGreaterThan(50);
  });

  it('reaches no client-only package from server code', () => {
    expect(clientOnlyReaches()).toEqual([]);
  });

  it("finds 'use client' after leading comments only", () => {
    expect(isClient("'use client';\nimport x from 'x';")).toBe(true);
    expect(isClient('// note\n/* block\n */\n  "use client";')).toBe(true);
    expect(isClient("import x from 'x';\n'use client';")).toBe(false);
    expect(isClient('/* unclosed')).toBe(false);
    expect(isClient(`${'/**/ '.repeat(5_000)}x`)).toBe(false);
  });

  it('reads runtime imports and skips type-only ones', () => {
    expect(
      importsOf(
        "import useSWR from 'swr';\nimport type { A } from 'a';\nexport type { B } from 'b';\nimport { c, type D } from 'c';\nimport 'side';\nexport { e } from './e';"
      )
    ).toEqual(['swr', 'c', 'side', './e']);
  });
});
