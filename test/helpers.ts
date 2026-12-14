import type { DnsResolver, MxRecordInfo } from '../src/types.js';

export interface Zone {
  /** MX records. `exchange: ''` or `'.'` is a null MX. */
  mx?: MxRecordInfo[];
  a?: string[];
  aaaa?: string[];
  /** TXT records, one string per record. Undefined → ENODATA. */
  txt?: string[];
  /** Throw this DNS error code for every query on the domain. */
  error?: string;
}

export interface FakeResolver extends DnsResolver {
  /** Query log, e.g. `MX example.com`. */
  readonly calls: string[];
  /** Highest number of queries that were in flight at the same time. */
  readonly peak: number;
  /** TXT queries, kept apart so MX/A call-count assertions stay exact. */
  readonly txtCalls: string[];
}

function dnsError(code: string): Error {
  const error = new Error(`fake DNS failure: ${code}`);
  (error as { code?: string }).code = code;
  return error;
}

/**
 * Zone-file-ish resolver.
 *
 * - unknown domain        → ENOTFOUND on every query
 * - `mx` undefined        → ENODATA for MX (RFC: no record, domain exists)
 * - `a`/`aaaa` undefined  → ENODATA for that family
 */
export function fakeResolver(zones: Record<string, Zone>): FakeResolver {
  const calls: string[] = [];
  const txtCalls: string[] = [];
  let inFlight = 0;
  let peak = 0;

  const track = async <T>(kind: string, domain: string, run: () => T): Promise<T> => {
    calls.push(`${kind} ${domain}`);
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    try {
      // Let the event loop tick so overlapping queries are observable.
      await new Promise((resolve) => setImmediate(resolve));
      return run();
    } finally {
      inFlight -= 1;
    }
  };

  const zoneFor = (domain: string): Zone => {
    const zone = zones[domain];
    if (zone === undefined) throw dnsError('ENOTFOUND');
    if (zone.error !== undefined) throw dnsError(zone.error);
    return zone;
  };

  return {
    calls,
    txtCalls,
    get peak() {
      return peak;
    },
    resolveTxt: async (domain) => {
      txtCalls.push(`TXT ${domain}`);
      const zone = zoneFor(domain);
      if (zone.txt === undefined) throw dnsError('ENODATA');
      return zone.txt.map((record) => [record]);
    },
    resolveMx: (domain) =>
      track('MX', domain, () => {
        const zone = zoneFor(domain);
        if (zone.mx === undefined) throw dnsError('ENODATA');
        return zone.mx;
      }),
    resolve4: (domain) =>
      track('A', domain, () => {
        const zone = zoneFor(domain);
        if (zone.a === undefined) throw dnsError('ENODATA');
        return zone.a;
      }),
    resolve6: (domain) =>
      track('AAAA', domain, () => {
        const zone = zoneFor(domain);
        if (zone.aaaa === undefined) throw dnsError('ENODATA');
        return zone.aaaa;
      }),
  };
}

/** A resolver that fails every query — models a broken/sandboxed network. */
export function deadResolver(code = 'ESERVFAIL'): FakeResolver {
  const calls: string[] = [];
  const txtCalls: string[] = [];
  const fail = (): never => {
    throw dnsError(code);
  };
  return {
    calls,
    txtCalls,
    peak: 0,
    resolveMx: async (domain: string): Promise<never> => {
      calls.push(`MX ${domain}`);
      return fail();
    },
    resolve4: async (domain: string): Promise<never> => {
      calls.push(`A ${domain}`);
      return fail();
    },
    resolve6: async (domain: string): Promise<never> => {
      calls.push(`AAAA ${domain}`);
      return fail();
    },
  };
}

/** Resolver that never answers, for timeout tests. */
export function hangingResolver(): DnsResolver {
  return {
    resolveMx: () => new Promise(() => {}),
    resolve4: () => new Promise(() => {}),
    resolve6: () => new Promise(() => {}),
  };
}
