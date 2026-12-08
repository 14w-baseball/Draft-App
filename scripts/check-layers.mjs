// Enforces the v2 layer rules (SPEC §2, AGENTS.md invariant 4):
// - only src/v2/data may import Firebase;
// - imports point one way, ui → state → data → core: no layer imports a layer above it
//   (type-only imports included).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const root = 'src/v2';
const ORDER = ['core', 'data', 'state', 'ui']; // lower index = lower layer
const layerOf = (file) => {
  const top = relative(root, file).split(sep)[0];
  return ORDER.includes(top) ? top : null;
};
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

const problems = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(path);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(name)) continue;
    const layer = layerOf(path);
    const text = readFileSync(path, 'utf8');
    for (const [, spec] of text.matchAll(IMPORT)) {
      if (/^(?:firebase|@firebase)(?:\/|$)/.test(spec) && layer !== 'data') {
        problems.push(`${path}: imports Firebase ('${spec}') outside src/v2/data`);
      }
      if (!spec.startsWith('.') || !layer) continue;
      const target = layerOf(resolve(dirname(path), spec));
      if (target && ORDER.indexOf(target) > ORDER.indexOf(layer)) {
        problems.push(`${path}: ${layer}/ imports from ${target}/ ('${spec}'), a layer above it`);
      }
    }
  }
}
walk(root);
if (problems.length) {
  console.error(`Layer check failed:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('Layer check: no Firebase imports outside src/v2/data; no upward imports (ui → state → data → core).');
