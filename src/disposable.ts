import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Disposable / throwaway mailbox domains.
 *
 * Source: https://github.com/disposable-email-domains/disposable-email-domains
 * (blocklist, CC0). Refreshed with `npm run update:disposable`.
 *
 * Matching walks parent labels, so `x.y.mailinator.com` matches
 * `mailinator.com`.
 */
const DATA_URL = new URL('./data/disposable-domains.txt', import.meta.url);

let cache: ReadonlySet<string> | null = null;

/** Load the bundled list once. Throws only if the package data file is missing. */
export function loadDisposableDomains(): ReadonlySet<string> {
  if (cache !== null) return cache;
  const raw = readFileSync(fileURLToPath(DATA_URL), 'utf8');
  const set = new Set<string>();
  for (const line of raw.split('\n')) {
    const entry = line.trim().toLowerCase();
    if (entry.length === 0 || entry.startsWith('#')) continue;
    set.add(entry);
  }
  cache = set;
  return cache;
}

export function disposableDomainCount(): number {
  return loadDisposableDomains().size;
}

/** True for a listed domain or any of its subdomains. Never throws. */
export function isDisposable(domain: string): boolean {
  if (typeof domain !== 'string' || domain.length === 0) return false;
  const labels = domain.trim().toLowerCase().replace(/\.$/, '').split('.');
  if (labels.length < 2) return false;
  const list = loadDisposableDomains();
  for (let i = 0; i < labels.length - 1; i += 1) {
    if (list.has(labels.slice(i).join('.'))) return true;
  }
  return false;
}
