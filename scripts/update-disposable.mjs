#!/usr/bin/env node
/**
 * Refresh src/data/disposable-domains.txt from the CC0 blocklist.
 *
 * Refuses to write a suspiciously small list so a broken upstream cannot
 * silently disable disposable detection.
 */
import { writeFile } from 'node:fs/promises';

const SOURCE =
  'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf';
const MIN_ENTRIES = 1000;
const TARGET = new URL('../src/data/disposable-domains.txt', import.meta.url);
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

const response = await fetch(SOURCE);
if (!response.ok) {
  console.error(`update:disposable — source returned HTTP ${response.status}`);
  process.exit(1);
}

const text = await response.text();
const domains = [
  ...new Set(
    text
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line.length > 0 && !line.startsWith('#') && DOMAIN.test(line)),
  ),
].sort();

if (domains.length < MIN_ENTRIES) {
  console.error(`update:disposable — only ${domains.length} valid domains; keeping the old list`);
  process.exit(1);
}

await writeFile(TARGET, `${domains.join('\n')}\n`, 'utf8');
console.log(`update:disposable — wrote ${domains.length} domains`);
