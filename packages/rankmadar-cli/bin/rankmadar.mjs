#!/usr/bin/env node
import path from 'node:path';
import { main } from '../src/index.mjs';

// The package installs two bin names: `rankmadar` (canonical) and `youst` (deprecated alias, kept
// so an existing build script does not break). Say so once, on stderr, and keep working.
const invokedAs = path.basename(process.argv[1] || '').replace(/\.m?js$/, '');
if (invokedAs === 'youst') {
  process.stderr.write('[rankmadar] the `youst` command is deprecated — use `rankmadar`; it is the same program\n');
}

main(process.argv.slice(2)).then((code) => process.exit(code || 0)).catch((e) => {
  console.error((e.code ? e.code + ': ' : '') + e.message);
  process.exit(1);
});
