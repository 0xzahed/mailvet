import { domainToASCII } from 'node:url';
import type { SyntaxErrorCode, SyntaxResult } from './types.js';

/** RFC 5321 §4.5.3.1 limits. */
const MAX_ADDRESS_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const MAX_DOMAIN_LENGTH = 255;
const MAX_LABEL_LENGTH = 63;

/** RFC 5322 dot-atom characters (no quoting, no comments, no folding). */
const LOCAL_ATOM = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
/** Plain TLDs are letters; a punycode TLD (`.рф` → `xn--p1ai`) has digits/hyphens. */
const TLD = /^(?:[a-z]{2,}|xn--[a-z0-9-]{2,})$/;

function fail(error: SyntaxErrorCode): SyntaxResult {
  return { valid: false, normalized: null, local: null, domain: null, error };
}

/**
 * Validate an address and produce `local@ascii-domain`.
 *
 * Local-part case is preserved; the domain is lower-cased and punycoded.
 * Quoted local parts (`"a b"@x.com`) and IP literals (`user@[1.2.3.4]`) are
 * intentionally rejected — see the SRS out-of-scope list.
 */
export function checkSyntax(input: string): SyntaxResult {
  if (typeof input !== 'string') return fail('empty');

  const address = input.trim();
  if (address.length === 0) return fail('empty');
  if (address.length > MAX_ADDRESS_LENGTH) return fail('address_too_long');
  // Checked before whitespace: the space lives inside the quotes.
  if (address.startsWith('"')) return fail('quoted_local_unsupported');
  if (/\s/.test(address)) return fail('invalid_syntax');

  const at = address.lastIndexOf('@');
  if (at <= 0 || at === address.length - 1) return fail('invalid_syntax');

  const local = address.slice(0, at);
  const rawDomain = address.slice(at + 1);

  if (local.includes('@')) return fail('invalid_syntax');
  if (local.includes('"')) return fail('quoted_local_unsupported');
  if (local.length > MAX_LOCAL_LENGTH) return fail('local_too_long');
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return fail('invalid_syntax');
  }
  for (const atom of local.split('.')) {
    if (!LOCAL_ATOM.test(atom)) return fail('invalid_syntax');
  }

  if (rawDomain.startsWith('[') || rawDomain.endsWith(']')) return fail('domain_invalid');
  if (rawDomain.length > MAX_DOMAIN_LENGTH) return fail('domain_invalid');

  const asciiDomain = domainToASCII(rawDomain);
  if (!asciiDomain) return fail('domain_invalid');

  const labels = asciiDomain.split('.');
  if (labels.length < 2) return fail('domain_invalid');
  for (const label of labels) {
    if (label.length === 0 || label.length > MAX_LABEL_LENGTH) return fail('domain_invalid');
    if (!DOMAIN_LABEL.test(label)) return fail('domain_invalid');
  }

  const tld = labels[labels.length - 1] as string;
  if (!TLD.test(tld)) return fail('domain_invalid');

  return {
    valid: true,
    normalized: `${local}@${asciiDomain}`,
    local,
    domain: asciiDomain,
  };
}
