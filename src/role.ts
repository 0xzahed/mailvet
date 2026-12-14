/**
 * Role / functional accounts. Mail to these reaches a team inbox, not a
 * person, so outreach to them is low value and can look like spam.
 *
 * 44 entries. Matching ignores case and the `+tag` suffix (RFC 5233).
 * Hand-maintained; informed by the `role-based-email-addresses` list.
 */
export const ROLE_ACCOUNTS: ReadonlySet<string> = new Set([
  'admin',
  'administrator',
  'abuse',
  'accounts',
  'billing',
  'careers',
  'contact',
  'devnull',
  'dns',
  'feedback',
  'ftp',
  'help',
  'hello',
  'hostmaster',
  'hr',
  'info',
  'inoc',
  'invalid',
  'jobs',
  'legal',
  'mailer-daemon',
  'marketing',
  'media',
  'nobody',
  'noreply',
  'no-reply',
  'office',
  'orders',
  'postmaster',
  'press',
  'privacy',
  'returns',
  'root',
  'sales',
  'security',
  'spam',
  'support',
  'sysadmin',
  'team',
  'test',
  'uucp',
  'usenet',
  'webmaster',
  'www',
]);

/** `Sales+x@` → `sales`. Never throws. */
export function isRoleAccount(local: string): boolean {
  if (typeof local !== 'string' || local.length === 0) return false;
  const plus = local.indexOf('+');
  const base = (plus === -1 ? local : local.slice(0, plus)).trim().toLowerCase();
  return ROLE_ACCOUNTS.has(base);
}
