import { DEFAULT_TIMEOUT_MS, createSystemResolver, lookupDomainSafe, toMxCheck } from './dns.js';
import type { DomainDnsOutcome } from './dns.js';
import { isDisposable } from './disposable.js';
import { isFreeProvider } from './freemail.js';
import { runPool } from './pool.js';
import { isRoleAccount } from './role.js';
import { checkSyntax } from './syntax.js';
import { suggestDomain } from './typo.js';
import type {
  Checks,
  DnsResolver,
  Reason,
  Status,
  StatusCounts,
  SyntaxResult,
  VerifyManyOptions,
  VerifyOptions,
  VerifyResult,
} from './types.js';

export const DEFAULT_CONCURRENCY = 10;
export const MAX_CONCURRENCY = 100;
/** Batch probes this domain first so a dead resolver reads as `unknown`. */
export const HEALTH_PROBE_DOMAIN = 'gmail.com';

const STATUS_RANK: Record<Status, number> = {
  invalid: 3,
  risky: 2,
  unknown: 1,
  likely_valid: 0,
};

export function worstStatus(current: Status, candidate: Status): Status {
  return STATUS_RANK[candidate] > STATUS_RANK[current] ? candidate : current;
}

/** Per-status tally for a batch. */
export function countStatuses(results: readonly VerifyResult[]): StatusCounts {
  const counts: StatusCounts = { invalid: 0, risky: 0, unknown: 0, likely_valid: 0 };
  for (const result of results) counts[result.status] += 1;
  return counts;
}

function normalizeTimeout(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.floor(parsed), 60_000);
}

function normalizeConcurrency(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_CONCURRENCY;
  return Math.min(Math.max(Math.floor(parsed), 1), MAX_CONCURRENCY);
}

interface Context {
  checkDns: boolean;
  lookup: (domain: string) => Promise<DomainDnsOutcome>;
}

function baseChecks(syntax: SyntaxResult): Checks {
  return { syntax, disposable: false, role: false, freeProvider: false };
}

/** Panic path: never report `invalid` because something unexpected broke. */
function unknownResult(email: string): VerifyResult {
  return {
    email,
    normalized: null,
    status: 'unknown',
    reasons: ['dns_error'],
    checks: baseChecks(checkSyntax('')),
  };
}

async function verifyOne(rawEmail: string, ctx: Context): Promise<VerifyResult> {
  const email = typeof rawEmail === 'string' ? rawEmail : '';
  const syntax = checkSyntax(email);
  const checks = baseChecks(syntax);

  if (!syntax.valid || syntax.domain === null || syntax.local === null) {
    const result: VerifyResult = {
      email,
      normalized: null,
      status: 'invalid',
      reasons: ['invalid_syntax'],
      checks,
    };
    return result;
  }

  const { local, domain } = syntax;
  const reasons: Reason[] = [];
  let status: Status = 'likely_valid';

  checks.disposable = isDisposable(domain);
  checks.role = isRoleAccount(local);
  checks.freeProvider = isFreeProvider(domain);

  const suggestionDomain = suggestDomain(domain);
  const suggestion = suggestionDomain === null ? undefined : `${local}@${suggestionDomain}`;

  if (ctx.checkDns) {
    const outcome = await ctx.lookup(domain);
    checks.mx = toMxCheck(outcome);
    if (outcome.ok) {
      if (outcome.kind === 'mx' && outcome.provider !== undefined) {
        checks.provider = outcome.provider;
      }
    } else if (outcome.kind === 'dns_error') {
      reasons.push('dns_error');
      status = worstStatus(status, 'unknown');
    } else {
      // null_mx or no_mail_server: the domain cannot receive mail.
      reasons.push(outcome.kind);
      status = worstStatus(status, 'invalid');
    }
  }

  if (checks.disposable) {
    reasons.push('disposable');
    status = worstStatus(status, 'risky');
  }
  if (checks.role) {
    reasons.push('role_account');
    status = worstStatus(status, 'risky');
  }
  if (suggestion !== undefined) {
    reasons.push('possible_typo');
    status = worstStatus(status, 'risky');
  }

  const result: VerifyResult = {
    email,
    normalized: syntax.normalized,
    status,
    reasons,
    checks,
  };
  if (suggestion !== undefined) result.suggestion = suggestion;
  return result;
}

function makeLookup(
  resolver: DnsResolver,
  timeoutMs: number,
  cache: Map<string, Promise<DomainDnsOutcome>>,
): (domain: string) => Promise<DomainDnsOutcome> {
  return (domain: string) => {
    const key = domain.toLowerCase().replace(/\.$/, '');
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const pending = lookupDomainSafe(key, resolver, timeoutMs);
    cache.set(key, pending);
    return pending;
  };
}

function resolveResolver(options: VerifyOptions, timeoutMs: number): DnsResolver {
  return options.resolver ?? createSystemResolver(timeoutMs);
}

/**
 * Verify one address. Never throws and never rejects: any unexpected failure
 * degrades to `unknown`.
 */
export async function verifyEmail(email: string, options: VerifyOptions = {}): Promise<VerifyResult> {
  try {
    const opts = options ?? {};
    const checkDns = opts.checkDns !== false;
    const timeoutMs = normalizeTimeout(opts.timeoutMs);
    const resolver = resolveResolver(opts, timeoutMs);
    const lookup = makeLookup(resolver, timeoutMs, new Map());
    return await verifyOne(email, { checkDns, lookup });
  } catch {
    return unknownResult(typeof email === 'string' ? email : '');
  }
}

/**
 * Verify many addresses.
 *
 * - results keep input order
 * - each domain is resolved once per batch (NFR-3)
 * - at most `concurrency` (default 10) lookups run at a time
 * - a batch whose DNS is broken returns `unknown`, never `invalid` (FR-16)
 */
export async function verifyEmails(
  emails: string[],
  options: VerifyManyOptions = {},
): Promise<VerifyResult[]> {
  const list = Array.isArray(emails) ? emails : [];
  if (list.length === 0) return [];

  try {
    const opts = options ?? {};
    const checkDns = opts.checkDns !== false;
    const timeoutMs = normalizeTimeout(opts.timeoutMs);
    const concurrency = normalizeConcurrency(opts.concurrency);
    const resolver = resolveResolver(opts, timeoutMs);
    const cache = new Map<string, Promise<DomainDnsOutcome>>();
    const lookupAll = makeLookup(resolver, timeoutMs, cache);

    let healthy = true;
    const domains = new Set<string>();
    for (const email of list) {
      const syntax = checkSyntax(typeof email === 'string' ? email : '');
      if (syntax.domain !== null) domains.add(syntax.domain);
    }

    if (checkDns && domains.size > 0) {
      const healthCheck = opts.healthCheck ?? opts.resolver === undefined;
      if (healthCheck) {
        const probe = await lookupAll(HEALTH_PROBE_DOMAIN);
        healthy = probe.kind !== 'dns_error';
      }
    }

    let lookup: (domain: string) => Promise<DomainDnsOutcome>;
    if (!healthy) {
      lookup = () =>
        Promise.resolve<DomainDnsOutcome>({
          ok: false,
          kind: 'dns_error',
          error: 'dns_unhealthy',
        });
    } else if (checkDns) {
      await runPool([...domains], concurrency, async (domain) => {
        await lookupAll(domain);
      });
      lookup = lookupAll;
    } else {
      lookup = lookupAll;
    }

    return await Promise.all(list.map((email) => verifyOne(email, { checkDns, lookup })));
  } catch {
    return list.map((email) => unknownResult(typeof email === 'string' ? email : ''));
  }
}
