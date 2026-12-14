import { describe, expect, it } from 'vitest';
import { fakeResolver } from './helpers.js';
import { FREE_PROVIDERS } from '../src/freemail.js';
import { MAIL_PROVIDERS, detectProvider } from '../src/provider.js';
import { ROLE_ACCOUNTS } from '../src/role.js';
import { isOneEditApart, suggestDomain } from '../src/typo.js';
import { verifyEmail } from '../src/verify.js';

const mx = (exchange: string) => [{ priority: 10, exchange }];

describe('FR-6 disposable domains', () => {
  it('flags a listed domain as risky', async () => {
    const result = await verifyEmail('a@mailinator.com', {
      resolver: fakeResolver({ 'mailinator.com': { mx: mx('mx.mailinator.com') } }),
    });
    expect(result.status).toBe('risky');
    expect(result.reasons).toContain('disposable');
    expect(result.checks.disposable).toBe(true);
  });

  it('flags a subdomain of a listed domain', async () => {
    const result = await verifyEmail('a@x.mailinator.com', { checkDns: false });
    expect(result.checks.disposable).toBe(true);
  });

  it('does not flag a normal domain', async () => {
    const result = await verifyEmail('a@acme.io', { checkDns: false });
    expect(result.checks.disposable).toBe(false);
  });
});

describe('FR-7 role accounts', () => {
  it('flags info@ as risky', async () => {
    const result = await verifyEmail('info@acme.io', { checkDns: false });
    expect(result.status).toBe('risky');
    expect(result.reasons).toContain('role_account');
  });

  it('ignores case and the +tag suffix', async () => {
    const result = await verifyEmail('Sales+outreach@acme.io', { checkDns: false });
    expect(result.checks.role).toBe(true);
  });

  it('flags a dotted role address by its first atom only', async () => {
    expect((await verifyEmail('admin@acme.io', { checkDns: false })).checks.role).toBe(true);
  });

  it('does not flag a person', async () => {
    const result = await verifyEmail('abu.zahed@acme.io', { checkDns: false });
    expect(result.checks.role).toBe(false);
  });

  it('ships exactly 44 role names', () => {
    expect(ROLE_ACCOUNTS.size).toBe(44);
  });
});

describe('FR-8 typo suggestion', () => {
  it('suggests yahoo.com for yahooo.com', async () => {
    const result = await verifyEmail('abu@yahooo.com', { checkDns: false });
    expect(result.status).toBe('risky');
    expect(result.reasons).toContain('possible_typo');
    expect(result.suggestion).toBe('abu@yahoo.com');
  });

  it('suggests gmail.com for gmial.com (transposition)', async () => {
    const result = await verifyEmail('abu@gmial.com', { checkDns: false });
    expect(result.suggestion).toBe('abu@gmail.com');
  });

  it('never flags a known domain as its own typo', () => {
    for (const domain of ['gmail.com', 'yahoo.com', 'outlook.com', 'protonmail.com']) {
      expect(suggestDomain(domain)).toBeNull();
    }
  });

  it('keeps the local part when suggesting', async () => {
    const result = await verifyEmail('Abu.Zahed@hotmial.com', { checkDns: false });
    expect(result.suggestion).toBe('Abu.Zahed@hotmail.com');
  });

  it('leaves unrelated domains alone', () => {
    for (const domain of ['acme.io', 'example.com', 'my-company.co.uk']) {
      expect(suggestDomain(domain)).toBeNull();
    }
  });

  it('detects one edit apart', () => {
    expect(isOneEditApart('gmial.com', 'gmail.com')).toBe(true);
    expect(isOneEditApart('gmail.com', 'gmail.com')).toBe(false);
    expect(isOneEditApart('gmai.com', 'gmail.com')).toBe(true);
    expect(isOneEditApart('gmailx.com', 'gmail.com')).toBe(true);
    expect(isOneEditApart('gnail.co', 'gmail.com')).toBe(false);
  });

  it('only suggests when the address cannot work as written', async () => {
    const noMail = await verifyEmail('abu@gmial.com', {
      resolver: fakeResolver({ 'gmial.com': {} }),
    });
    expect(noMail.suggestion).toBe('abu@gmail.com');

    const nullMx = await verifyEmail('abu@gmial.com', {
      resolver: fakeResolver({ 'gmial.com': { mx: [{ priority: 0, exchange: '.' }] } }),
    });
    expect(nullMx.suggestion).toBe('abu@gmail.com');

    const working = await verifyEmail('abu@gmial.com', {
      resolver: fakeResolver({ 'gmial.com': { mx: mx('mx.gmial.com') } }),
    });
    expect(working.suggestion).toBeUndefined();
    expect(working.reasons).not.toContain('possible_typo');
  });

  it('keeps the suggestion in offline mode', async () => {
    const result = await verifyEmail('abu@gmial.com', { checkDns: false });
    expect(result.suggestion).toBe('abu@gmail.com');
    expect(result.reasons).toContain('possible_typo');
  });
});

describe('FR-17 TLD typos', () => {
  it('suggests .com for .con', async () => {
    const result = await verifyEmail('abu@yahoo.con', { checkDns: false });
    expect(result.suggestion).toBe('abu@yahoo.com');
    expect(result.reasons).toContain('possible_typo');
  });

  it('suggests .com for .cmo and .comm', () => {
    expect(suggestDomain('example.cmo')).toBe('example.com');
    expect(suggestDomain('example.comm')).toBe('example.com');
  });

  it('does not touch a real TLD', () => {
    expect(suggestDomain('example.com')).toBeNull();
    expect(suggestDomain('example.co.uk')).toBeNull();
  });
});

describe('FR-9 free provider and mail provider', () => {
  it('marks gmail.com as a free provider', async () => {
    const result = await verifyEmail('abu@gmail.com', {
      resolver: fakeResolver({ 'gmail.com': { mx: mx('gmail-smtp-in.l.google.com') } }),
    });
    expect(result.checks.freeProvider).toBe(true);
    expect(result.checks.provider).toBe('google');
  });

  it('detects Microsoft 365', () => {
    expect(detectProvider(['acme-io.mail.protection.outlook.com'])).toBe('microsoft');
  });

  it('detects Zoho', () => {
    expect(detectProvider(['mx.zoho.com'])).toBe('zoho');
  });

  it('detects nine providers', () => {
    expect(MAIL_PROVIDERS).toHaveLength(9);
  });

  it('ships 28 free providers', () => {
    expect(FREE_PROVIDERS.size).toBe(28);
  });

  it('returns no provider for an unknown host', () => {
    expect(detectProvider(['mx.acme.io'])).toBeUndefined();
  });

  it('handles a trailing dot in the MX host', () => {
    expect(detectProvider(['aspmx.l.google.com.'])).toBe('google');
  });
});
