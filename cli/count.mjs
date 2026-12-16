import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'reports', 'dist', 'img', 'media', 'downloads']);
const MAX_BYTES = 2 * 1024 * 1024;

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, acc);
    } else if (/\.html?$/i.test(entry.name)) {
      const st = fs.statSync(full);
      if (st.size <= MAX_BYTES) acc.push({ full, size: st.size });
    }
  }
  return acc;
}

const root = 'E:/_rankmadar_site_out';
const all = walk(root);
const fac = all.filter((f) => f.full.replace(/\\/g, '/').includes('/factories/'));
console.log('total html:', all.length, '| factories:', fac.length);
console.log('biggest:', Math.max(...all.map((f) => f.size)), 'bytes');
console.log('sample:', fac.slice(0, 3).map((f) => f.full));
