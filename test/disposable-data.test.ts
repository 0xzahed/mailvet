import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { disposableDomainCount, isDisposable, loadDisposableDomains } from '../src/disposable.js';

const DATA = fileURLToPath(new URL('../src/data/disposable-domains.txt', import.meta.url));
const lines = readFileSync(DATA, 'utf8')
  .split('\n')
  .filter((line) => line.length > 0);

describe('FR-15 disposable list', () => {
  it('ships a usable list', () => {
    expect(disposableDomainCount()).toBeGreaterThanOrEqual(1000);
    expect(disposableDomainCount()).toBe(lines.length);
  });

  it('is sorted, lower-case and free of comments', () => {
    expect(lines).toEqual([...lines].sort());
    for (const line of lines) {
      expect(line).toBe(line.toLowerCase());
      expect(line.startsWith('#')).toBe(false);
      expect(line).not.toMatch(/\s/);
    }
  });

  it('has no duplicates', () => {
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('catches the obvious throwaway providers', () => {
    for (const domain of ['mailinator.com', 'guerrillamail.com', '10minutemail.com']) {
      expect(isDisposable(domain)).toBe(true);
    }
  });

  it('never lists a mainstream mailbox provider', () => {
    const list = loadDisposableDomains();
    const mainstream = [
      'gmail.com',
      'yahoo.com',
      'outlook.com',
      'hotmail.com',
      'protonmail.com',
      'icloud.com',
      'zoho.com',
      'gmx.net',
      'yandex.com',
    ];
    for (const domain of mainstream) {
      expect(list.has(domain), `${domain} must not be in the disposable list`).toBe(false);
    }
  });
});
