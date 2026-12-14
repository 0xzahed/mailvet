/**
 * Mail provider fingerprinting from MX hostnames.
 *
 * 9 providers, matched by hostname suffix — so `gmail-smtp-in.l.google.com`,
 * `alt1.aspmx.l.google.com` and `aspmx.l.google.com` all map to `google`.
 */
export interface MailProvider {
  readonly name: string;
  /** Hostname patterns; a match is either an exact host or a `.` suffix. */
  readonly hosts: readonly string[];
}

export const MAIL_PROVIDERS: readonly MailProvider[] = [
  { name: 'google', hosts: ['google.com', 'googlemail.com'] },
  {
    name: 'microsoft',
    hosts: ['outlook.com', 'protection.outlook.com', 'hotmail.com', 'office365.com'],
  },
  { name: 'zoho', hosts: ['zoho.com', 'zohomail.com'] },
  { name: 'yahoo', hosts: ['yahoodns.net'] },
  { name: 'apple', hosts: ['icloud.com', 'apple.com'] },
  { name: 'proton', hosts: ['protonmail.ch', 'proton.me', 'proton.ch'] },
  { name: 'yandex', hosts: ['yandex.net', 'yandex.ru'] },
  { name: 'mailru', hosts: ['mail.ru'] },
  { name: 'tencent', hosts: ['qq.com', 'tencent.com'] },
];

/** Map an MX hostname (trailing dot allowed) to a provider name. */
export function detectProvider(exchanges: readonly string[]): string | undefined {
  for (const raw of exchanges) {
    if (typeof raw !== 'string') continue;
    const host = raw.trim().toLowerCase().replace(/\.$/, '');
    if (host.length === 0) continue;
    for (const provider of MAIL_PROVIDERS) {
      for (const pattern of provider.hosts) {
        if (host === pattern || host.endsWith(`.${pattern}`)) return provider.name;
      }
    }
  }
  return undefined;
}
