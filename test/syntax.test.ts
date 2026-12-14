import { describe, expect, it } from 'vitest';
import { checkSyntax } from '../src/syntax.js';

describe('FR-1 syntax', () => {
  it('accepts a plain address', () => {
    const result = checkSyntax('abu@example.com');
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe('abu@example.com');
    expect(result.local).toBe('abu');
    expect(result.domain).toBe('example.com');
  });

  it('rejects a domain without a dot', () => {
    const result = checkSyntax('a@b');
    expect(result.valid).toBe(false);
    expect(result.error).toBe('domain_invalid');
  });

  it('accepts a punycode TLD', () => {
    const result = checkSyntax('user@пример.рф');
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe('user@xn--e1afmkfd.xn--p1ai');
  });

  it('still rejects a numeric TLD', () => {
    expect(checkSyntax('a@example.123').valid).toBe(false);
  });

  it('rejects a 65 character local part', () => {
    const result = checkSyntax(`${'a'.repeat(65)}@example.com`);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('local_too_long');
  });

  it('accepts a 64 character local part', () => {
    expect(checkSyntax(`${'a'.repeat(64)}@example.com`).valid).toBe(true);
  });

  it('rejects a quoted local part', () => {
    const result = checkSyntax('"a b"@example.com');
    expect(result.valid).toBe(false);
    expect(result.error).toBe('quoted_local_unsupported');
  });

  it('rejects an empty input', () => {
    expect(checkSyntax('').error).toBe('empty');
    expect(checkSyntax('   ').error).toBe('empty');
  });

  it('rejects an address over 254 characters', () => {
    const local = 'a'.repeat(64);
    const rest = 'b'.repeat(200);
    const result = checkSyntax(`${local}@${rest}.com`);
    expect(result.error).toBe('address_too_long');
  });

  it('rejects consecutive, leading and trailing dots', () => {
    expect(checkSyntax('two..dots@example.com').error).toBe('invalid_syntax');
    expect(checkSyntax('.leading@example.com').error).toBe('invalid_syntax');
    expect(checkSyntax('trailing.@example.com').error).toBe('invalid_syntax');
  });

  it('rejects two @ signs and a missing @', () => {
    expect(checkSyntax('a@b@example.com').error).toBe('invalid_syntax');
    expect(checkSyntax('no-at-sign.com').error).toBe('invalid_syntax');
  });

  it('rejects an IP literal domain', () => {
    expect(checkSyntax('user@[1.2.3.4]').error).toBe('domain_invalid');
  });

  it('rejects whitespace inside the address', () => {
    expect(checkSyntax('a b@example.com').error).toBe('invalid_syntax');
  });

  it('rejects a single-character TLD', () => {
    expect(checkSyntax('a@example.c').error).toBe('domain_invalid');
  });

  it('keeps dot-atom specials in the local part', () => {
    expect(checkSyntax("a.b+tag!#$%&'*/=?^_`{|}~-@example.com").valid).toBe(true);
  });
});

describe('FR-2 normalization', () => {
  it('trims surrounding spaces', () => {
    expect(checkSyntax('  abu@example.com  ').normalized).toBe('abu@example.com');
  });

  it('lower-cases the domain only', () => {
    const result = checkSyntax('Abu.Zahed@Example.COM');
    expect(result.normalized).toBe('Abu.Zahed@example.com');
    expect(result.local).toBe('Abu.Zahed');
  });

  it('punycodes an international domain', () => {
    const result = checkSyntax('user@München.DE');
    expect(result.normalized).toBe('user@xn--mnchen-3ya.de');
    expect(result.domain).toBe('xn--mnchen-3ya.de');
  });
});
