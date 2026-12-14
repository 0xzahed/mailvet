/**
 * Consumer mailbox providers. Mail to these is usually a personal address,
 * which is fine for a person — the flag lets callers decide policy
 * (e.g. B2B outreach may want to skip them).
 *
 * 28 entries, hand-maintained, exact domain match only.
 */
export const FREE_PROVIDERS: ReadonlySet<string> = new Set([
  '163.com',
  'aol.com',
  'fastmail.com',
  'gmail.com',
  'gmx.com',
  'gmx.de',
  'gmx.net',
  'googlemail.com',
  'hotmail.com',
  'hushmail.com',
  'icloud.com',
  'live.com',
  'mac.com',
  'mail.com',
  'mail.ru',
  'me.com',
  'msn.com',
  'outlook.com',
  'proton.me',
  'protonmail.com',
  'qq.com',
  'tutanota.com',
  'web.de',
  'yahoo.co.uk',
  'yahoo.com',
  'yandex.com',
  'yandex.ru',
  'zoho.com',
]);

export function isFreeProvider(domain: string): boolean {
  if (typeof domain !== 'string' || domain.length === 0) return false;
  return FREE_PROVIDERS.has(domain.toLowerCase());
}
