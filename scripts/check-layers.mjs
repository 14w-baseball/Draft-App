// Fails if anything under src/v2 outside src/v2/data imports Firebase (SPEC §2).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = 'src/v2';
const bad = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (relative(root, path) !== 'data') walk(path);
    } else if (/\.(ts|tsx)$/.test(name) && /(?:from|import\s*\(|import)\s*['"](?:firebase|@firebase)(?:\/|['"])/.test(readFileSync(path, 'utf8'))) {
      bad.push(path);
    }
  }
}
walk(root);
if (bad.length) {
  console.error(`Firebase imports outside src/v2/data:\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log('Layer check: no Firebase imports outside src/v2/data.');
