import { DEFAULT_TIMEOUT_MS, createSystemResolver, lookupDomainSafe, toMxCheck } from './dns.js';
import type { DomainDnsOutcome } from './dns.js';
import { NEW_DOMAIN_DAYS, createRdapLookup, domainAgeDays, safeRegistrationLookup } from './age.js';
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
  RegistrationLookup,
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

/** 0 disables the deadline (library default). */
function normalizeDeadline(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(Math.floor(parsed), 10 * 60_000);
}

function normalizeProbeDomain(value: unknown): string {
  if (typeof value !== 'string') return HEALTH_PROBE_DOMAIN;
  const domain = value.trim().toLowerCase().replace(/\.$/, '');
  return domain.length > 0 ? domain : HEALTH_PROBE_DOMAIN;
}

function deadlineOutcome(): DomainDnsOutcome {
  return { ok: false, kind: 'dns_error', error: 'deadline_exceeded' };
}

/**
 * Caps every lookup at a shared budget (`end`, epoch ms; 0 = none), so a
 * 500-row upload cannot outlive the HTTP request. Lookups that miss the budget
 * resolve to `late()` — `unknown` for DNS, "no date" for domain age.
 */
function withDeadline<T>(
  lookup: (domain: string) => Promise<T>,
  end: number,
  late: () => T,
): (domain: string) => Promise<T> {
  if (end <= 0) return lookup;

  return (domain: string) => {
    const remaining = end - Date.now();
    if (remaining <= 0) return Promise.resolve(late());

    return new Promise<T>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(late());
      }, remaining);
      if (typeof timer.unref === 'function') timer.unref();

      void lookup(domain).then((outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      });
    });
  };
}

interface Context {
  checkDns: boolean;
  lookup: (domain: string) => Promise<DomainDnsOutcome>;
  /** Present only when `checkDomainAge` is on. */
  age?: (domain: string) => Promise<Date | null>;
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
  let suggestion: string | undefined =
    suggestionDomain === null ? undefined : `${local}@${suggestionDomain}`;

  if (ctx.checkDns) {
    const outcome = await ctx.lookup(domain);
    checks.mx = toMxCheck(outcome);
    if (outcome.ok) {
      if (outcome.kind === 'mx' && outcome.provider !== undefined) {
        checks.provider = outcome.provider;
      }
      if (outcome.spf !== undefined) checks.spf = outcome.spf;
      if (outcome.dmarc !== undefined) checks.dmarc = outcome.dmarc;

      // Only for a domain that works: a dead one is already `invalid`.
      if (ctx.age !== undefined && !checks.freeProvider) {
        const registered = await ctx.age(domain);
        if (registered !== null) {
          checks.registered = registered.toISOString();
          checks.domainAgeDays = domainAgeDays(registered);
        }
      }
    } else if (outcome.kind === 'dns_error') {
      reasons.push('dns_error');
      status = worstStatus(status, 'unknown');
    } else {
      // null_mx or no_mail_server: the domain cannot receive mail.
      reasons.push(outcome.kind);
      status = worstStatus(status, 'invalid');
    }

    // A domain that can receive mail is real; do not second-guess it. A typo
    // is only worth reporting when the address cannot work as written, and
    // never when DNS failed (then we simply do not know).
    if (suggestion !== undefined && (outcome.ok || outcome.kind === 'dns_error')) {
      suggestion = undefined;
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
  if (checks.domainAgeDays !== undefined && checks.domainAgeDays < NEW_DOMAIN_DAYS) {
    reasons.push('new_domain');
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

function cached<T>(
  lookup: (domain: string) => Promise<T>,
): (domain: string) => Promise<T> {
  const cache = new Map<string, Promise<T>>();
  return (domain: string) => {
    const key = domain.toLowerCase().replace(/\.$/, '');
    let pending = cache.get(key);
    if (pending === undefined) {
      pending = lookup(key);
      cache.set(key, pending);
    }
    return pending;
  };
}

/** Builds the shared DNS + domain-age lookups for one call. */
function buildLookups(opts: VerifyOptions): Omit<Context, 'checkDns'> {
  const timeoutMs = normalizeTimeout(opts.timeoutMs);
  const deadlineMs = normalizeDeadline(opts.deadlineMs);
  const end = deadlineMs > 0 ? Date.now() + deadlineMs : 0;
  const resolver = resolveResolver(opts, timeoutMs);

  const lookup = withDeadline(makeLookup(resolver, timeoutMs, new Map()), end, deadlineOutcome);
  if (opts.checkDomainAge !== true || opts.checkDns === false) return { lookup };

  const registration: RegistrationLookup = safeRegistrationLookup(
    opts.registrationLookup ?? createRdapLookup(timeoutMs),
  );
  const age = withDeadline(cached(registration), end, () => null);
  return { lookup, age };
}

/**
 * Verify one address. Never throws and never rejects: any unexpected failure
 * degrades to `unknown`.
 */
export async function verifyEmail(email: string, options: VerifyOptions = {}): Promise<VerifyResult> {
  try {
    const opts = options ?? {};
    const checkDns = opts.checkDns !== false;
    return await verifyOne(email, { checkDns, ...buildLookups(opts) });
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
    const concurrency = normalizeConcurrency(opts.concurrency);
    const { lookup: lookupAll, age } = buildLookups(opts);
    const probeDomain = normalizeProbeDomain(opts.healthProbeDomain);

    let healthy = true;
    const domains = new Set<string>();
    for (const email of list) {
      const syntax = checkSyntax(typeof email === 'string' ? email : '');
      if (syntax.domain !== null) domains.add(syntax.domain);
    }

    if (checkDns && domains.size > 0) {
      const healthCheck = opts.healthCheck ?? opts.resolver === undefined;
      if (healthCheck) {
        const probe = await lookupAll(probeDomain);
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
        const outcome = await lookupAll(domain);
        // Warm the age cache inside the same concurrency budget.
        if (age !== undefined && outcome.ok && !isFreeProvider(domain)) await age(domain);
      });
      lookup = lookupAll;
    } else {
      lookup = lookupAll;
    }

    const ctx: Context = healthy && age !== undefined ? { checkDns, lookup, age } : { checkDns, lookup };
    return await Promise.all(list.map((email) => verifyOne(email, ctx)));
  } catch {
    return list.map((email) => unknownResult(typeof email === 'string' ? email : ''));
  }
}
