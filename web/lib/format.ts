import type { Status, VerifyResult } from './types';

export const REPO_URL = 'https://github.com/0xzahed/mailvet';
export const MAX_ADDRESSES = 100;

export const SAMPLE = `abu@gmail.com
info@acme.io
sales@mailinator.com
abu@yahooo.com
first.last@acme`;

/** One-click examples under the single-address input. */
export const TRY_EXAMPLES = ['abu@yahooo.com', 'sales@mailinator.com', 'info@github.com'];

export const STATUSES: Status[] = ['likely_valid', 'risky', 'unknown', 'invalid'];

export const STATUS_HELP: Record<Status, string> = {
  likely_valid: 'Every check passed. Safe to send — though no tool can prove the inbox exists.',
  risky: 'It can receive mail, but it is disposable, a team inbox, a likely typo or a brand-new domain.',
  unknown: 'DNS did not answer in time, so nothing is claimed either way. Try again later.',
  invalid: 'Mail cannot be delivered: broken syntax, no mail server, or a domain that refuses mail.',
};

export type Tone = 'good' | 'warn' | 'bad' | 'neutral';

export const REASON_TONE: Record<string, Tone> = {
  invalid_syntax: 'bad',
  no_mail_server: 'bad',
  null_mx: 'bad',
  dns_error: 'neutral',
  disposable: 'warn',
  role_account: 'warn',
  possible_typo: 'warn',
  new_domain: 'warn',
};

export interface CheckRow {
  label: string;
  value: string;
  tone: Tone;
}

export function splitEmails(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const value = part.trim();
    if (value.length === 0 || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Data rows in a CSV, counting quoted line breaks as part of the field. */
export function countCsvRows(text: string): number {
  let rows = 0;
  let inQuotes = false;
  let lineHasContent = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (lineHasContent) rows += 1;
      lineHasContent = false;
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      continue;
    }
    if (ch !== '﻿' && ch.trim().length > 0) lineHasContent = true;
  }
  if (lineHasContent) rows += 1;
  return Math.max(0, rows - 1);
}

export function formatAge(days: number): string {
  if (days >= 365) {
    const years = Math.floor(days / 365);
    return `${years} year${years === 1 ? '' : 's'}`;
  }
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function mailHostSummary(result: VerifyResult): string {
  const { checks } = result;
  if (checks.provider) return checks.provider;
  const top = checks.mx?.records?.[0]?.exchange;
  if (top) return top;
  if (checks.mx?.implicit) return 'A record';
  return '';
}

export function checkRows(result: VerifyResult): CheckRow[] {
  const { checks } = result;
  const rows: CheckRow[] = [];

  rows.push(
    checks.syntax.valid
      ? { label: 'Syntax', value: 'Valid', tone: 'good' }
      : { label: 'Syntax', value: (checks.syntax.error ?? 'invalid').replace(/_/g, ' '), tone: 'bad' },
  );
  if (!checks.syntax.valid) return rows;

  const mx = checks.mx;
  if (mx === undefined) {
    rows.push({ label: 'Mail server', value: 'Not checked (DNS off)', tone: 'neutral' });
  } else if (mx.error) {
    rows.push({ label: 'Mail server', value: `DNS error · ${mx.error}`, tone: 'warn' });
  } else if (mx.nullMx) {
    rows.push({ label: 'Mail server', value: 'Null MX: accepts no mail', tone: 'bad' });
  } else if (!mx.found) {
    rows.push({ label: 'Mail server', value: 'None found', tone: 'bad' });
  } else if (mx.implicit) {
    rows.push({ label: 'Mail server', value: 'No MX, uses A/AAAA', tone: 'good' });
  } else {
    const records = mx.records ?? [];
    const first = records[0];
    const more = records.length > 1 ? ` +${records.length - 1}` : '';
    rows.push({
      label: 'Mail server',
      value: first ? `${first.exchange}${more}` : 'Found',
      tone: 'good',
    });
  }

  if (checks.provider || checks.freeProvider) {
    const parts = [checks.provider, checks.freeProvider ? 'free mail' : null].filter(Boolean);
    rows.push({ label: 'Provider', value: parts.join(' · '), tone: 'neutral' });
  }

  if (mx?.found) {
    rows.push({
      label: 'SPF',
      value: checks.spf === undefined ? 'Unknown' : checks.spf ? 'Published' : 'Not published',
      tone: checks.spf ? 'good' : 'neutral',
    });
    rows.push({
      label: 'DMARC',
      value: checks.dmarc === undefined ? 'Unknown' : checks.dmarc ? 'Published' : 'Not published',
      tone: checks.dmarc ? 'good' : 'neutral',
    });
  }

  rows.push({
    label: 'Disposable',
    value: checks.disposable ? 'Throwaway domain' : 'No',
    tone: checks.disposable ? 'warn' : 'good',
  });
  rows.push({
    label: 'Role account',
    value: checks.role ? 'Team inbox' : 'No',
    tone: checks.role ? 'warn' : 'good',
  });

  if (checks.domainAgeDays !== undefined) {
    const young = checks.domainAgeDays < 30;
    rows.push({
      label: 'Domain age',
      value: formatAge(checks.domainAgeDays),
      tone: young ? 'warn' : 'good',
    });
  }

  return rows;
}
