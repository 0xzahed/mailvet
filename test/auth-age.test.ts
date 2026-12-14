import { describe, expect, it } from 'vitest';
import { fakeResolver } from './helpers.js';
import { domainAgeDays, parseRegistrationDate } from '../src/age.js';
import { verifyEmail, verifyEmails } from '../src/verify.js';
import type { RegistrationLookup } from '../src/types.js';

const mx = [{ priority: 10, exchange: 'mx.acme.io' }];
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number): Date => new Date(Date.now() - n * DAY);

describe('SPF and DMARC signal', () => {
  it('reports both when published', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({
        'acme.io': { mx, txt: ['google-site-verification=x', 'v=spf1 include:_spf.google.com ~all'] },
        '_dmarc.acme.io': { txt: ['v=DMARC1; p=reject'] },
      }),
    });
    expect(result.checks.spf).toBe(true);
    expect(result.checks.dmarc).toBe(true);
    expect(result.status).toBe('likely_valid');
  });

  it('reports false when absent, without changing the verdict', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({ 'acme.io': { mx, txt: ['some-other-record'] } }),
    });
    expect(result.checks.spf).toBe(false);
    expect(result.checks.dmarc).toBe(false);
    expect(result.status).toBe('likely_valid');
    expect(result.reasons).toEqual([]);
  });

  it('omits the fields when the TXT lookup fails', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({
        'acme.io': { mx },
        '_dmarc.acme.io': { error: 'ESERVFAIL' },
      }),
    });
    expect(result.checks.spf).toBe(false);
    expect(result.checks.dmarc).toBeUndefined();
    expect(result.status).toBe('likely_valid');
  });

  it('works for an implicit (A record) mail host', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({ 'acme.io': { a: ['192.0.2.1'], txt: ['v=spf1 -all'] } }),
    });
    expect(result.checks.mx?.implicit).toBe(true);
    expect(result.checks.spf).toBe(true);
  });

  it('skips TXT for a domain that cannot receive mail', async () => {
    const resolver = fakeResolver({ 'acme.io': { mx: [{ priority: 0, exchange: '.' }] } });
    const result = await verifyEmail('abu@acme.io', { resolver });
    expect(result.status).toBe('invalid');
    expect(resolver.txtCalls).toEqual([]);
    expect(result.checks.spf).toBeUndefined();
  });

  it('does not match look-alike records', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({
        'acme.io': { mx, txt: ['v=spf10 foo'] },
        '_dmarc.acme.io': { txt: ['v=DMARC2; p=none'] },
      }),
    });
    expect(result.checks.spf).toBe(false);
    expect(result.checks.dmarc).toBe(false);
  });
});

describe('domain age (RDAP)', () => {
  const zones = { 'acme.io': { mx }, 'old.io': { mx }, 'gmail.com': { mx } };

  it('flags a domain registered under 30 days ago as risky', async () => {
    const lookup: RegistrationLookup = async () => daysAgo(3);
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver(zones),
      checkDomainAge: true,
      registrationLookup: lookup,
    });
    expect(result.status).toBe('risky');
    expect(result.reasons).toEqual(['new_domain']);
    expect(result.checks.domainAgeDays).toBe(3);
    expect(result.checks.registered).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('leaves an old domain alone', async () => {
    const result = await verifyEmail('abu@old.io', {
      resolver: fakeResolver(zones),
      checkDomainAge: true,
      registrationLookup: async () => daysAgo(4000),
    });
    expect(result.status).toBe('likely_valid');
    expect(result.checks.domainAgeDays).toBe(4000);
  });

  it('is off by default', async () => {
    let called = 0;
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver(zones),
      registrationLookup: async () => {
        called += 1;
        return daysAgo(1);
      },
    });
    expect(called).toBe(0);
    expect(result.checks.domainAgeDays).toBeUndefined();
  });

  it('never runs offline or for free-mail providers', async () => {
    let called = 0;
    const lookup: RegistrationLookup = async () => {
      called += 1;
      return daysAgo(1);
    };
    await verifyEmail('abu@acme.io', { checkDns: false, checkDomainAge: true, registrationLookup: lookup });
    await verifyEmail('abu@gmail.com', {
      resolver: fakeResolver(zones),
      checkDomainAge: true,
      registrationLookup: lookup,
    });
    expect(called).toBe(0);
  });

  it('treats a failed or throwing lookup as unknown age, not a verdict', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver(zones),
      checkDomainAge: true,
      registrationLookup: async () => {
        throw new Error('rate limited');
      },
    });
    expect(result.status).toBe('likely_valid');
    expect(result.checks.domainAgeDays).toBeUndefined();
  });

  it('looks each domain up once per batch', async () => {
    const seen: string[] = [];
    const results = await verifyEmails(['a@acme.io', 'b@acme.io', 'c@old.io', 'd@gmail.com'], {
      resolver: fakeResolver(zones),
      checkDomainAge: true,
      registrationLookup: async (domain) => {
        seen.push(domain);
        return domain === 'acme.io' ? daysAgo(2) : daysAgo(900);
      },
    });
    expect(seen.sort()).toEqual(['acme.io', 'old.io']);
    expect(results.map((r) => r.status)).toEqual(['risky', 'risky', 'likely_valid', 'likely_valid']);
  });

  it('gives up at the batch deadline without blocking the verdict', async () => {
    const started = Date.now();
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver(zones),
      checkDomainAge: true,
      deadlineMs: 50,
      registrationLookup: () => new Promise(() => {}),
    });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result.status).toBe('likely_valid');
    expect(result.checks.domainAgeDays).toBeUndefined();
  });
});

describe('RDAP parsing', () => {
  it('reads the registration event', () => {
    const date = parseRegistrationDate({
      events: [
        { eventAction: 'last changed', eventDate: '2025-01-01T00:00:00Z' },
        { eventAction: 'registration', eventDate: '1997-09-15T04:00:00Z' },
      ],
    });
    expect(date?.toISOString()).toBe('1997-09-15T04:00:00.000Z');
  });

  it('returns null for junk', () => {
    expect(parseRegistrationDate(null)).toBeNull();
    expect(parseRegistrationDate({ events: 'x' })).toBeNull();
    expect(parseRegistrationDate({ events: [{ eventAction: 'registration', eventDate: 'nope' }] })).toBeNull();
  });

  it('counts whole days and never goes negative', () => {
    const now = new Date('2026-12-14T00:00:00Z');
    expect(domainAgeDays(new Date('2026-12-01T12:00:00Z'), now)).toBe(12);
    expect(domainAgeDays(new Date('2027-01-01T00:00:00Z'), now)).toBe(0);
  });
});

describe('CLI --domain-age', () => {
  it('is off unless asked for', async () => {
    const { parseArgs } = await import('../src/cli.js');
    expect(parseArgs(['a@b.co']).domainAge).toBe(false);
    expect(parseArgs(['--domain-age', 'a@b.co']).domainAge).toBe(true);
  });
});
