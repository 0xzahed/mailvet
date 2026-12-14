import { describe, expect, it } from 'vitest';
import { verifyEmails } from '../src/verify.js';

/**
 * NFR-2: 10,000 addresses without DNS must finish in under a second.
 * Generous margin for slow CI machines.
 */
describe('NFR-2 performance', () => {
  it('checks 10,000 addresses offline in under one second', async () => {
    const emails = Array.from({ length: 10_000 }, (_, i) => `user${i}@example.com`);
    const started = performance.now();
    const results = await verifyEmails(emails, { checkDns: false });
    const elapsed = performance.now() - started;

    expect(results).toHaveLength(10_000);
    expect(results.every((result) => result.status === 'likely_valid')).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });
});
