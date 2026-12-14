/**
 * verimail — check whether an email address is worth sending to.
 *
 * No mail is sent and SMTP (port 25) is never used, so `likely_valid` is a
 * strong signal, not proof: fake inboxes, catch-all domains and full mailboxes
 * can only be found over SMTP.
 */
export { checkSyntax } from './syntax.js';
export { verifyEmail, verifyEmails, countStatuses, worstStatus } from './verify.js';
export {
  DEFAULT_CONCURRENCY,
  HEALTH_PROBE_DOMAIN,
  MAX_CONCURRENCY,
} from './verify.js';
export { createSystemResolver, lookupDomain, lookupDomainSafe, lookupMailAuth } from './dns.js';
export type { DomainDnsOutcome, MailAuth } from './dns.js';
export { NEW_DOMAIN_DAYS, createRdapLookup, domainAgeDays, parseRegistrationDate } from './age.js';
export { isDisposable, loadDisposableDomains, disposableDomainCount } from './disposable.js';
export { isRoleAccount, ROLE_ACCOUNTS } from './role.js';
export { isFreeProvider, FREE_PROVIDERS } from './freemail.js';
export { detectProvider, MAIL_PROVIDERS } from './provider.js';
export { suggestDomain, isOneEditApart, TYPO_TARGETS } from './typo.js';
export {
  verifyCsv,
  parseCsv,
  stringifyCsv,
  findEmailColumn,
  CSV_RESULT_COLUMNS,
} from './csv.js';
export type { CsvVerifyResult, CsvVerifyOptions } from './csv.js';
export { packageVersion } from './version.js';
export type {
  Checks,
  DnsResolver,
  MxCheck,
  MxRecordInfo,
  Reason,
  RegistrationLookup,
  Status,
  StatusCounts,
  SyntaxErrorCode,
  SyntaxResult,
  VerifyManyOptions,
  VerifyOptions,
  VerifyResult,
} from './types.js';
