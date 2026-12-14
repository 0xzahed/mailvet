import { describe, expect, it } from 'vitest';
import { deadResolver, fakeResolver } from './helpers.js';
import { countStatuses, verifyEmail, verifyEmails, worstStatus } from '../src/verify.js';
import type { VerifyResult } from '../src/types.js';

const mx = [{ priority: 10, exchange: 'mx.acme.io' }];

describe('FR-10 status precedence', () => {
  it('ranks invalid above risky', () => {
    expect(worstStatus('likely_valid', 'invalid')).toBe('invalid');
    expect(worstStatus('risky', 'invalid')).toBe('invalid');
  });

  it('ranks risky above unknown', () => {
    expect(worstStatus('unknown', 'risky')).toBe('risky');
  });

  it('ranks unknown above likely_valid', () => {
    expect(worstStatus('likely_valid', 'unknown')).toBe('unknown');
  });

  it('keeps invalid when a disposable domain has a null MX', async () => {
    const result = await verifyEmail('a@mailinator.com', {
      resolver: fakeResolver({ 'mailinator.com': { mx: [{ priority: 0, exchange: '.' }] } }),
    });
    expect(result.status).toBe('invalid');
    expect(result.reasons).toContain('null_mx');
    expect(result.reasons).toContain('disposable');
  });

  it('reports every reason that applies', async () => {
    const result = await verifyEmail('info@gmial.com', {
      resolver: fakeResolver({ 'gmial.com': {} }),
    });
    expect(result.reasons).toContain('role_account');
    expect(result.reasons).toContain('possible_typo');
    expect(result.reasons).toContain('disposable');
    // No MX and no A/AAAA: the domain cannot receive mail, so the typo
    // suggestion is useful — but invalid outranks risky.
    expect(result.status).toBe('invalid');
  });

  it('does not second-guess a domain that can receive mail', async () => {
    const result = await verifyEmail('abu@yahooo.com', {
      resolver: fakeResolver({ 'yahooo.com': { mx } }),
    });
    expect(result.reasons).not.toContain('possible_typo');
    expect(result.suggestion).toBeUndefined();
    expect(result.status).toBe('likely_valid');
  });

  it('passes everything with likely_valid and no reasons', async () => {
    const result = await verifyEmail('abu@acme.io', { resolver: fakeResolver({ 'acme.io': { mx } }) });
    expect(result.status).toBe('likely_valid');
    expect(result.reasons).toEqual([]);
    expect(result.suggestion).toBeUndefined();
  });
});

describe('FR-12 skipping DNS', () => {
  it('never touches the resolver when checkDns is false', async () => {
    const resolver = deadResolver();
    const result = await verifyEmail('abu@acme.io', { checkDns: false, resolver });
    expect(resolver.calls).toEqual([]);
    expect(result.checks.mx).toBeUndefined();
    expect(result.status).toBe('likely_valid');
  });

  it('still applies the offline checks', async () => {
    const result = await verifyEmail('info@gmial.com', { checkDns: false });
    expect(result.status).toBe('risky');
    expect(result.checks.disposable).toBe(true);
    expect(result.checks.role).toBe(true);
  });

  it('skips DNS for a batch too', async () => {
    const resolver = deadResolver();
    const results = await verifyEmails(['a@acme.io', 'b@acme.io'], {
      checkDns: false,
      resolver,
    });
    expect(resolver.calls).toEqual([]);
    expect(results.every((r) => r.checks.mx === undefined)).toBe(true);
  });
});

describe('NFR-5 never throws', () => {
  it('survives non-string input', async () => {
    const result = await verifyEmail(undefined as unknown as string);
    expect(result.status).toBe('invalid');
    expect(result.reasons).toEqual(['invalid_syntax']);
  });

  it('survives a resolver that throws synchronously', async () => {
    const exploding = {
      resolveMx: () => {
        throw new Error('boom');
      },
      resolve4: () => [],
      resolve6: () => [],
    } as never;
    const result = await verifyEmail('abu@acme.io', { resolver: exploding });
    expect(result.status).toBe('unknown');
  });

  it('survives a batch with a broken resolver', async () => {
    const results = await verifyEmails(['a@acme.io'], {
      resolver: {
        resolveMx: async () => {
          throw new Error('boom');
        },
        resolve4: async () => [],
        resolve6: async () => [],
      },
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.status).toBe('unknown');
  });

  it('counts statuses', () => {
    const results: VerifyResult[] = [
      { email: 'a', normalized: null, status: 'invalid', reasons: [], checks: { syntax: { valid: false, normalized: null, local: null, domain: null }, disposable: false, role: false, freeProvider: false } },
      { email: 'b', normalized: null, status: 'risky', reasons: [], checks: { syntax: { valid: false, normalized: null, local: null, domain: null }, disposable: false, role: false, freeProvider: false } },
      { email: 'c', normalized: null, status: 'risky', reasons: [], checks: { syntax: { valid: false, normalized: null, local: null, domain: null }, disposable: false, role: false, freeProvider: false } },
    ];
    expect(countStatuses(results)).toEqual({ invalid: 1, risky: 2, unknown: 0, likely_valid: 0 });
  });
});
