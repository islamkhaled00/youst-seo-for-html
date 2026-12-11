#!/usr/bin/env node
import { main } from '../src/index.mjs';

main(process.argv.slice(2)).then((code) => process.exit(code || 0)).catch((e) => {
  console.error((e.code ? e.code + ': ' : '') + e.message);
  process.exit(1);
});
