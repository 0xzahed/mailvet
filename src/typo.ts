import { FREE_PROVIDERS } from './freemail.js';

/**
 * Typo detection for the domains people mistype most.
 *
 * Two rules, both conservative:
 *   1. one edit away from a popular domain (`gmial.com`, `yahooo.com`)
 *   2. known TLD typo (`.con`, `.cmo`, `.comm` → `.com`)
 *
 * A domain that is already known-good is never flagged — otherwise `gmail.com`
 * itself would look like a typo of `gmail.com`.
 */
export const TYPO_TARGETS: readonly string[] = [
  'aol.com',
  'gmail.com',
  'gmx.com',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'msn.com',
  'outlook.com',
  'protonmail.com',
  'yahoo.com',
  'zoho.com',
];

/** TLDs that only ever appear as a typo of `.com`. */
const TLD_TYPOS: Readonly<Record<string, string>> = {
  cmo: 'com',
  comm: 'com',
  con: 'com',
};

const KNOWN_GOOD: ReadonlySet<string> = new Set([...FREE_PROVIDERS, ...TYPO_TARGETS]);

/** True when `a` and `b` differ by one insert, delete, substitute or swap. */
export function isOneEditApart(a: string, b: string): boolean {
  if (a === b) return false;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;

  if (la === lb) {
    const diffs: number[] = [];
    for (let i = 0; i < la; i += 1) {
      if (a[i] !== b[i]) {
        diffs.push(i);
        if (diffs.length > 2) return false;
      }
    }
    if (diffs.length === 1) return true;
    const [first, second] = diffs;
    if (first === undefined || second === undefined) return false;
    return second === first + 1 && a[first] === b[second] && a[second] === b[first];
  }

  const longer = la > lb ? a : b;
  const shorter = la > lb ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < longer.length && j < shorter.length) {
    if (longer[i] === shorter[j]) {
      i += 1;
      j += 1;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    i += 1;
  }
  return true;
}

/** Suggested replacement domain, or null when nothing is obviously wrong. */
export function suggestDomain(domain: string): string | null {
  if (typeof domain !== 'string') return null;
  const candidate = domain.trim().toLowerCase();
  if (candidate.length === 0) return null;
  if (KNOWN_GOOD.has(candidate)) return null;

  let best: string | null = null;
  for (const target of TYPO_TARGETS) {
    if (isOneEditApart(candidate, target)) {
      if (best === null || target.length < best.length) best = target;
    }
  }
  if (best !== null) return best;

  const dot = candidate.lastIndexOf('.');
  if (dot > 0) {
    const tld = candidate.slice(dot + 1);
    const fixed = TLD_TYPOS[tld];
    if (fixed !== undefined) return `${candidate.slice(0, dot)}.${fixed}`;
  }

  return null;
}
