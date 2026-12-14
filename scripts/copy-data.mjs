#!/usr/bin/env node
/** Copy non-TypeScript runtime data next to the compiled output. */
import { cp, mkdir } from 'node:fs/promises';

const from = new URL('../src/data/', import.meta.url);
const to = new URL('../dist/data/', import.meta.url);

await mkdir(to, { recursive: true });
await cp(from, to, { recursive: true });
console.log('build — copied data files to dist/data');
