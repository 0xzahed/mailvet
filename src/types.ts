/**
 * Public types for verimail.
 *
 * A result never claims that a mailbox exists. `likely_valid` means every
 * offline/ DNS check passed — it is not proof of deliverability.
 */

/** Four-step verdict. Worst wins: invalid > risky > unknown > likely_valid. */
export type Status = 'invalid' | 'risky' | 'unknown' | 'likely_valid';

/** Every reason a status can carry. All applicable reasons are reported. */
export type Reason =
  | 'invalid_syntax'
  | 'no_mail_server'
  | 'null_mx'
  | 'dns_error'
  | 'disposable'
  | 'role_account'
  | 'possible_typo';

/** Detailed syntax failure codes, returned by `checkSyntax`. */
export type SyntaxErrorCode =
  | 'empty'
  | 'address_too_long'
  | 'local_too_long'
  | 'domain_invalid'
  | 'quoted_local_unsupported'
  | 'invalid_syntax';

export interface SyntaxResult {
  valid: boolean;
  /** `local@ascii-domain` when valid, otherwise null. */
  normalized: string | null;
  local: string | null;
  domain: string | null;
  error?: SyntaxErrorCode;
}

export interface MxRecordInfo {
  priority: number;
  exchange: string;
}

export interface MxCheck {
  /** True when the domain can receive mail (real MX or A/AAAA fallback). */
  found: boolean;
  /** True when there is no MX record but the domain has an A/AAAA record. */
  implicit?: boolean;
  /** True when the only MX is the RFC 7505 null MX `.`. */
  nullMx?: boolean;
  records?: MxRecordInfo[];
  /** Machine-readable DNS failure, e.g. `ETIMEOUT` or `ENOTFOUND`. */
  error?: string;
}

export interface Checks {
  syntax: SyntaxResult;
  /** Absent when DNS checks were skipped (`checkDns: false`). */
  mx?: MxCheck;
  disposable: boolean;
  role: boolean;
  freeProvider: boolean;
  /** MX-based mail provider, when recognised. */
  provider?: string;
}

export interface VerifyResult {
  /** Exactly the string that was passed in. */
  email: string;
  /** `local@ascii-domain`, or null when syntax is invalid. */
  normalized: string | null;
  status: Status;
  reasons: Reason[];
  /** Corrected address, when `possible_typo` was detected. */
  suggestion?: string;
  checks: Checks;
}

/** Minimal DNS surface — lets tests inject a fake resolver. */
export interface DnsResolver {
  resolveMx(domain: string): Promise<MxRecordInfo[]>;
  resolve4(domain: string): Promise<string[]>;
  resolve6(domain: string): Promise<string[]>;
}

export interface VerifyOptions {
  /** Run DNS checks. Default `true`. When false, no network call happens. */
  checkDns?: boolean;
  /** Per-query DNS timeout in ms. Default `5000`. */
  timeoutMs?: number;
  /**
   * Whole-operation deadline in ms. Lookups still pending when it passes read
   * as `unknown` (`dns_error: deadline_exceeded`). Default `0` (no deadline);
   * the HTTP service sets one so a big upload cannot outlive the request.
   */
  deadlineMs?: number;
  /** Custom resolver (tests, custom DNS). Default: system resolver. */
  resolver?: DnsResolver;
  /**
   * Batch only: probe a known domain before the batch so a broken resolver
   * yields `unknown` instead of `invalid`. Default: `true` for the system
   * resolver, `false` when a custom `resolver` is injected.
   */
  healthCheck?: boolean;
}

export interface VerifyManyOptions extends VerifyOptions {
  /** Parallel DNS lookups. Default `10`, clamped to 1..100. */
  concurrency?: number;
  /**
   * Batch only: domain used for the health probe. Default `gmail.com`.
   * Override when that name is blocked on the network.
   */
  healthProbeDomain?: string;
}

export type StatusCounts = Record<Status, number>;
