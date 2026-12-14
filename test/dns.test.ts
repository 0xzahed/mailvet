import { describe, expect, it } from 'vitest';
import { deadResolver, fakeResolver, hangingResolver } from './helpers.js';
import { verifyEmail, verifyEmails } from '../src/verify.js';

const googleMx = [{ priority: 10, exchange: 'aspmx.l.google.com' }];

describe('FR-3 MX lookup and A/AAAA fallback', () => {
  it('accepts a domain with an MX record', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({ 'acme.io': { mx: googleMx } }),
    });
    expect(result.status).toBe('likely_valid');
    expect(result.checks.mx?.found).toBe(true);
    expect(result.checks.mx?.implicit).toBeUndefined();
  });

  it('falls back to A when there is no MX record', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({ 'acme.io': { a: ['93.184.216.34'] } }),
    });
    expect(result.status).toBe('likely_valid');
    expect(result.checks.mx).toEqual({ found: true, implicit: true });
  });

  it('falls back to AAAA when there is no A record', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({ 'acme.io': { aaaa: ['2606:2800:220:1::1'] } }),
    });
    expect(result.checks.mx?.implicit).toBe(true);
    expect(result.status).toBe('likely_valid');
  });

  it('rejects a domain with no mail server', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({ 'acme.io': {} }),
    });
    expect(result.status).toBe('invalid');
    expect(result.reasons).toContain('no_mail_server');
  });

  it('rejects an NXDOMAIN domain', async () => {
    const result = await verifyEmail('abu@nope.tld', { resolver: fakeResolver({}) });
    expect(result.status).toBe('invalid');
    expect(result.reasons).toContain('no_mail_server');
  });
});

describe('FR-4 null MX', () => {
  it('rejects a lone null MX', async () => {
    const result = await verifyEmail('abu@nullmx.test', {
      resolver: fakeResolver({ 'nullmx.test': { mx: [{ priority: 0, exchange: '.' }] } }),
    });
    expect(result.status).toBe('invalid');
    expect(result.reasons).toContain('null_mx');
    expect(result.checks.mx?.nullMx).toBe(true);
  });

  it('treats an empty exchange as null MX', async () => {
    const result = await verifyEmail('abu@nullmx.test', {
      resolver: fakeResolver({ 'nullmx.test': { mx: [{ priority: 0, exchange: '' }] } }),
    });
    expect(result.reasons).toContain('null_mx');
  });

  it('ignores a null MX when a real MX is present', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: fakeResolver({
        'acme.io': {
          mx: [
            { priority: 0, exchange: '.' },
            { priority: 10, exchange: 'mx.acme.io' },
          ],
        },
      }),
    });
    expect(result.status).toBe('likely_valid');
    expect(result.reasons).not.toContain('null_mx');
  });
});

describe('FR-5 DNS failures stay unknown', () => {
  it('returns unknown on SERVFAIL', async () => {
    const result = await verifyEmail('abu@acme.io', { resolver: deadResolver('ESERVFAIL') });
    expect(result.status).toBe('unknown');
    expect(result.reasons).toEqual(['dns_error']);
  });

  it('returns unknown on a timeout and never throws', async () => {
    const result = await verifyEmail('abu@acme.io', {
      resolver: hangingResolver(),
      timeoutMs: 40,
    });
    expect(result.status).toBe('unknown');
    expect(result.checks.mx?.error).toBe('ETIMEOUT');
  });

  it('keeps syntax errors invalid even when DNS is down', async () => {
    const result = await verifyEmail('not-an-address', { resolver: deadResolver() });
    expect(result.status).toBe('invalid');
    expect(result.reasons).toEqual(['invalid_syntax']);
  });
});

describe('FR-16 DNS health check', () => {
  it('marks a whole batch unknown when the resolver is broken', async () => {
    const resolver = deadResolver('ETIMEOUT');
    const results = await verifyEmails(
      ['a@acme.io', 'b@example.com', 'c@mailinator.com'],
      { resolver, healthCheck: true, timeoutMs: 40 },
    );
    // mailinator.com is disposable, and risky outranks unknown (FR-10).
    expect(results.map((r) => r.status)).toEqual(['unknown', 'unknown', 'risky']);
    for (const result of results) {
      expect(result.reasons).toContain('dns_error');
      expect(result.status).not.toBe('invalid');
    }
    // One probe only — the batch never pretends to know a domain.
    expect(resolver.calls).toEqual(['MX gmail.com']);
  });

  it('skips the probe when a batch has nothing to look up', async () => {
    const resolver = deadResolver();
    const results = await verifyEmails(['bad@@address'], { resolver, healthCheck: true });
    expect(resolver.calls).toEqual([]);
    expect(results[0]?.status).toBe('invalid');
  });

  it('runs normally when the probe succeeds', async () => {
    const resolver = fakeResolver({
      'gmail.com': { mx: googleMx },
      'acme.io': { mx: [{ priority: 5, exchange: 'mx.acme.io' }] },
    });
    const results = await verifyEmails(['a@acme.io'], { resolver, healthCheck: true });
    expect(results[0]?.status).toBe('likely_valid');
  });
});
