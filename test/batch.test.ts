import { describe, expect, it } from 'vitest';
import { fakeResolver } from './helpers.js';
import { DEFAULT_CONCURRENCY, MAX_CONCURRENCY, verifyEmails } from '../src/verify.js';

const mx = [{ priority: 10, exchange: 'mx.example.com' }];

function zoneMap(domains: string[]) {
  const zones: Record<string, { mx: { priority: number; exchange: string }[] }> = {};
  for (const domain of domains) zones[domain] = { mx };
  return zones;
}

describe('FR-11 batch verification', () => {
  it('returns results in input order', async () => {
    const domains = ['a.com', 'b.com', 'c.com'];
    const results = await verifyEmails(
      domains.map((d) => `x@${d}`),
      { resolver: fakeResolver(zoneMap(domains)) },
    );
    expect(results.map((r) => r.email)).toEqual(['x@a.com', 'x@b.com', 'x@c.com']);
  });

  it('looks each domain up once', async () => {
    const resolver = fakeResolver(zoneMap(['acme.io']));
    await verifyEmails(['a@acme.io', 'b@acme.io', 'c@acme.io'], { resolver });
    const mxCalls = resolver.calls.filter((call) => call === 'MX acme.io');
    expect(mxCalls).toHaveLength(1);
  });

  it('still verifies every address', async () => {
    const resolver = fakeResolver(zoneMap(['acme.io']));
    const results = await verifyEmails(['a@acme.io', 'info@acme.io'], { resolver });
    expect(results).toHaveLength(2);
    expect(results[0]?.status).toBe('likely_valid');
    expect(results[1]?.status).toBe('risky');
  });

  it('respects the concurrency limit', async () => {
    const domains = Array.from({ length: 20 }, (_, i) => `d${i}.test`);
    const resolver = fakeResolver(zoneMap(domains));
    await verifyEmails(
      domains.map((d) => `x@${d}`),
      { resolver, concurrency: 3 },
    );
    expect(resolver.peak).toBeLessThanOrEqual(3);
  });

  it('never exceeds the maximum concurrency', async () => {
    const domains = Array.from({ length: 30 }, (_, i) => `d${i}.test`);
    const resolver = fakeResolver(zoneMap(domains));
    await verifyEmails(domains.map((d) => `x@${d}`), {
      resolver,
      concurrency: 500,
    });
    expect(resolver.peak).toBeLessThanOrEqual(MAX_CONCURRENCY);
  });

  it('defaults to 10 in flight', async () => {
    const domains = Array.from({ length: 25 }, (_, i) => `d${i}.test`);
    const resolver = fakeResolver(zoneMap(domains));
    await verifyEmails(domains.map((d) => `x@${d}`), { resolver });
    expect(DEFAULT_CONCURRENCY).toBe(10);
    expect(resolver.peak).toBeLessThanOrEqual(10);
    expect(resolver.peak).toBeGreaterThan(1);
  });

  it('returns an empty array for no input', async () => {
    expect(await verifyEmails([])).toEqual([]);
  });

  it('handles thousands of addresses offline quickly', async () => {
    const emails = Array.from({ length: 5000 }, (_, i) => `user${i}@acme.io`);
    const started = performance.now();
    const results = await verifyEmails(emails, { checkDns: false });
    const elapsed = performance.now() - started;
    expect(results).toHaveLength(5000);
    expect(elapsed).toBeLessThan(3000);
  });
});
