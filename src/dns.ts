import { Resolver } from 'node:dns/promises';
import { detectProvider } from './provider.js';
import type { DnsResolver, MxCheck, MxRecordInfo } from './types.js';

export const DEFAULT_TIMEOUT_MS = 5000;
/** NFR-3: every query is retried once. */
const DNS_TRIES = 2;

/**
 * NXDOMAIN: the domain itself does not exist, so no record type can exist.
 * c-ares reports this as ENOTFOUND; the aliases cover other resolver stacks.
 */
const NXDOMAIN_CODES = new Set(['ENOTFOUND', 'ENODOMAIN', 'NXDOMAIN', 'NOTFOUND']);
/** NODATA: the domain exists but has no record of this type. */
const NODATA_CODES = new Set(['ENODATA', 'ENONAME']);

type Absence = 'nxdomain' | 'nodata' | 'resolver';

function classify(err: unknown): Absence {
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string') {
      if (NXDOMAIN_CODES.has(code)) return 'nxdomain';
      if (NODATA_CODES.has(code)) return 'nodata';
    }
  }
  return 'resolver';
}

/** SPF/DMARC presence. A field is absent when its TXT lookup failed. */
export interface MailAuth {
  spf?: boolean;
  dmarc?: boolean;
}

export type DomainDnsOutcome =
  | ({ ok: true; kind: 'mx'; records: MxRecordInfo[]; provider?: string } & MailAuth)
  | ({ ok: true; kind: 'implicit' } & MailAuth)
  | { ok: false; kind: 'null_mx' }
  | { ok: false; kind: 'no_mail_server' }
  | { ok: false; kind: 'dns_error'; error: string };

/** System resolver with the SRS timeout/retry budget. */
export function createSystemResolver(timeoutMs: number = DEFAULT_TIMEOUT_MS): DnsResolver {
  const resolver = new Resolver({ timeout: timeoutMs, tries: DNS_TRIES });
  return {
    resolveMx: (domain) => resolver.resolveMx(domain),
    resolve4: (domain) => resolver.resolve4(domain),
    resolve6: (domain) => resolver.resolve6(domain),
    resolveTxt: (domain) => resolver.resolveTxt(domain),
  };
}

function errorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) return code;
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) return 'EUNKNOWN';
  }
  return 'EUNKNOWN';
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${label} lookup timed out after ${ms} ms`);
      (err as { code?: string }).code = 'ETIMEOUT';
      reject(err);
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function isNullMx(record: MxRecordInfo): boolean {
  if (typeof record.exchange !== 'string') return true;
  const exchange = record.exchange.trim();
  return exchange === '' || exchange === '.';
}

/**
 * True / false when the TXT answer is known, undefined when the resolver
 * failed. Absence (NXDOMAIN / NODATA) is a definite `false`.
 */
async function hasTxtRecord(
  resolver: DnsResolver,
  name: string,
  prefix: RegExp,
  budget: number,
): Promise<boolean | undefined> {
  if (typeof resolver.resolveTxt !== 'function') return undefined;
  try {
    const records = await withTimeout(resolver.resolveTxt(name), budget, 'TXT');
    if (!Array.isArray(records)) return false;
    return records.some((chunks) => prefix.test(Array.isArray(chunks) ? chunks.join('') : String(chunks)));
  } catch (err) {
    return classify(err) === 'resolver' ? undefined : false;
  }
}

const SPF_RECORD = /^\s*v=spf1(\s|$)/i;
const DMARC_RECORD = /^\s*v=DMARC1\s*(;|$)/i;

/** SPF on the domain, DMARC on `_dmarc.<domain>`. Never throws. */
export async function lookupMailAuth(
  domain: string,
  resolver: DnsResolver,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<MailAuth> {
  const budget = Math.max(timeoutMs * (DNS_TRIES + 1), 100);
  const [spf, dmarc] = await Promise.all([
    hasTxtRecord(resolver, domain, SPF_RECORD, budget),
    hasTxtRecord(resolver, `_dmarc.${domain}`, DMARC_RECORD, budget),
  ]);
  const auth: MailAuth = {};
  if (spf !== undefined) auth.spf = spf;
  if (dmarc !== undefined) auth.dmarc = dmarc;
  return auth;
}

/**
 * Resolve a domain to "can it receive mail?".
 *
 * Order: MX → null MX → A/AAAA fallback (RFC 5321 §5.1) → no mail server.
 * Any resolver-level failure returns `dns_error` so callers can answer
 * `unknown` rather than blaming the address.
 */
export async function lookupDomain(
  domain: string,
  resolver: DnsResolver,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<DomainDnsOutcome> {
  // Outer guard: two tries per query, still bounded by the caller's timeout.
  const budget = Math.max(timeoutMs * (DNS_TRIES + 1), 100);

  let mxRecords: MxRecordInfo[] = [];
  try {
    const raw = await withTimeout(resolver.resolveMx(domain), budget, 'MX');
    mxRecords = Array.isArray(raw) ? raw : [];
  } catch (err) {
    const absence = classify(err);
    if (absence === 'resolver') {
      return { ok: false, kind: 'dns_error', error: errorCode(err) };
    }
    // NXDOMAIN: the name does not exist, so A/AAAA cannot exist either.
    if (absence === 'nxdomain') {
      return { ok: false, kind: 'no_mail_server' };
    }
    mxRecords = [];
  }

  const usable = mxRecords.filter((record) => !isNullMx(record));

  if (usable.length === 0 && mxRecords.length > 0) {
    // RFC 7505: a lone `.` exchange means "this domain accepts no mail".
    return { ok: false, kind: 'null_mx' };
  }

  if (usable.length > 0) {
    const records = [...usable].sort((a, b) => a.priority - b.priority);
    const provider = detectProvider(records.map((record) => record.exchange));
    const auth = await lookupMailAuth(domain, resolver, timeoutMs);
    return provider === undefined
      ? { ok: true, kind: 'mx', records, ...auth }
      : { ok: true, kind: 'mx', records, provider, ...auth };
  }

  for (const family of ['A', 'AAAA'] as const) {
    try {
      const addresses =
        family === 'A'
          ? await withTimeout(resolver.resolve4(domain), budget, 'A')
          : await withTimeout(resolver.resolve6(domain), budget, 'AAAA');
      if (Array.isArray(addresses) && addresses.length > 0) {
        return { ok: true, kind: 'implicit', ...(await lookupMailAuth(domain, resolver, timeoutMs)) };
      }
    } catch (err) {
      const absence = classify(err);
      if (absence === 'resolver') {
        return { ok: false, kind: 'dns_error', error: errorCode(err) };
      }
      if (absence === 'nxdomain') {
        return { ok: false, kind: 'no_mail_server' };
      }
    }
  }

  return { ok: false, kind: 'no_mail_server' };
}

/** `lookupDomain` that can never throw or hang. */
export async function lookupDomainSafe(
  domain: string,
  resolver: DnsResolver,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<DomainDnsOutcome> {
  try {
    return await lookupDomain(domain, resolver, timeoutMs);
  } catch (err) {
    return { ok: false, kind: 'dns_error', error: errorCode(err) };
  }
}

export function toMxCheck(outcome: DomainDnsOutcome): MxCheck {
  switch (outcome.kind) {
    case 'mx':
      return { found: true, records: outcome.records };
    case 'implicit':
      return { found: true, implicit: true };
    case 'null_mx':
      return { found: false, nullMx: true };
    case 'no_mail_server':
      return { found: false };
    case 'dns_error':
      return { found: false, error: outcome.error };
    default:
      return { found: false };
  }
}
