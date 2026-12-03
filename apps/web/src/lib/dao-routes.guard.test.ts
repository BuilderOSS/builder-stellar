import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Tribe links have one owner: lib/dao-routes.ts. On a white-label site the tribe lives at `/`, not
 * `/dao/<id>/` (docs/WHITE_LABEL_SITES.md), so a `/dao/` path written by hand anywhere else is a
 * broken link there. Use daoRoute() for links and daoPathLabel() for copy.
 */
const SRC = join(__dirname, '..');
/** The files that may spell the path: the route builder, and the site routing that maps onto it. */
const OWNERS = new Set(['lib/dao-routes.ts', 'lib/site-config/routing.ts']);
/** A `/dao/` path inside a string or template literal, but not the API's `/api/dao/`. */
const HAND_WRITTEN = /[`'"]\/dao\//;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('tribe links', () => {
  it('are built only by lib/dao-routes.ts', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const name = relative(SRC, file);
      if (OWNERS.has(name) || name.endsWith('.generated.ts')) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          const code = line.trim();
          // Comments may describe paths.
          if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return;
          if (HAND_WRITTEN.test(code)) offenders.push(`${name}:${index + 1}: ${code}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
