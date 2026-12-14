import { describe, expect, it } from 'vitest';
import {
  CSV_RESULT_COLUMNS,
  findEmailColumn,
  parseCsv,
  stringifyCsv,
  verifyCsv,
} from '../src/csv.js';
import { fakeResolver } from './helpers.js';

const mx = [{ priority: 10, exchange: 'mx.acme.io' }];

describe('CSV parsing', () => {
  it('reads plain rows', () => {
    expect(parseCsv('a,b\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('reads quoted fields with commas, quotes and newlines', () => {
    const rows = parseCsv('name,note\n"Acme, Inc.","he said ""hi""\nok"\n');
    expect(rows[1]).toEqual(['Acme, Inc.', 'he said "hi"\nok']);
  });

  it('handles CRLF and a BOM', () => {
    expect(parseCsv('\uFEFFa,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('round-trips through the writer', () => {
    const rows = [
      ['name', 'email'],
      ['Acme, Inc.', 'a@acme.io'],
    ];
    expect(parseCsv(stringifyCsv(rows))).toEqual(rows);
  });
});

describe('FR-18 CSV verification', () => {
  it('finds the email column by header name', () => {
    expect(findEmailColumn(['company', 'Work Email', 'role'], [])).toBe(1);
  });

  it('falls back to sniffing values', () => {
    expect(findEmailColumn(['contact', 'domain'], [['a@acme.io', 'acme.io']])).toBe(0);
  });

  it('returns -1 when nothing looks like an email', () => {
    expect(findEmailColumn(['name', 'age'], [['Abu', '30']])).toBe(-1);
  });

  it('appends the result columns', async () => {
    const csv = 'name,email\nAbu,abu@acme.io\nBot,info@acme.io\n';
    const result = await verifyCsv(csv, {
      resolver: fakeResolver({ 'acme.io': { mx } }),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.column).toBe('email');
    expect(result.rows).toBe(2);
    expect(result.csv.split('\n')[0]).toBe(`name,email,${CSV_RESULT_COLUMNS.join(',')}`);
    expect(result.summary).toEqual({ invalid: 0, risky: 1, unknown: 0, likely_valid: 1 });

    const [header, first, second] = parseCsv(result.csv);
    expect(header?.slice(-4)).toEqual([...CSV_RESULT_COLUMNS]);
    expect(first?.[2]).toBe('likely_valid');
    expect(second?.[2]).toBe('risky');
    expect(second?.[3]).toBe('role_account');
  });

  it('reports a missing email column', async () => {
    const result = await verifyCsv('name,age\nAbu,30\n', { checkDns: false });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe('no_email_column');
  });

  it('reports an empty file', async () => {
    const result = await verifyCsv('', { checkDns: false });
    expect(result.ok).toBe(false);
  });

  it('leaves blank rows blank instead of inventing a status', async () => {
    const result = await verifyCsv('email\n\nabu@acme.io\n', { checkDns: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rows = parseCsv(result.csv);
    expect(rows[1]).toEqual(['', '', '', '', '']);
    expect(rows[2]?.[1]).toBe('likely_valid');
  });

  it('honours an explicit column name', async () => {
    const result = await verifyCsv('joined,mail\n2020,x@acme.io\n', {
      checkDns: false,
      column: 'mail',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.column).toBe('mail');
  });
});
