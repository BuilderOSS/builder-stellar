import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

// A server module that imports a function from a 'use client' module gets a client reference that
// throws when called ("Attempted to call X() from the server"). The auction gate route broke this way.
const SRC = join(__dirname, '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : walk(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const isClient = (source: string) => /^\s*['"]use client['"]/.test(source);
const moduleId = (path: string) =>
  '@/' +
  relative(SRC, path)
    .replace(/\.tsx?$/, '')
    .replace(/\/index$/, '');

describe('server and client module boundary', () => {
  it('no API route or server module imports from a client module', () => {
    const files = walk(SRC).map((path) => ({ path, source: readFileSync(path, 'utf8') }));
    const clientModules = new Set(files.filter((f) => isClient(f.source)).map((f) => moduleId(f.path)));
    const offenders = files
      .filter((f) => !isClient(f.source))
      .filter((f) => {
        const rel = relative(SRC, f.path);
        return rel.startsWith('app/api/') || /(^|\/)server(\.tsx?$|\/)/.test(rel) || f.source.includes("'server-only'");
      })
      .flatMap((f) =>
        [...f.source.matchAll(/from '(@\/[^']+)'/g)]
          .map((m) => m[1])
          .filter((id) => clientModules.has(id))
          .map((id) => `${relative(SRC, f.path)} -> ${id}`)
      );
    expect(offenders).toEqual([]);
  });
});
