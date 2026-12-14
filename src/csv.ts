import type { StatusCounts, VerifyManyOptions, VerifyResult } from './types.js';
import { countStatuses, verifyEmails } from './verify.js';

/** Columns appended by `verifyCsv`. */
export const CSV_RESULT_COLUMNS = [
  'verimail_status',
  'verimail_reasons',
  'verimail_normalized',
  'verimail_suggestion',
] as const;

const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEADER_HINT = /(^|[^a-z])(e[-_ ]?mail|mail)([^a-z]|$)/i;

/** RFC 4180-ish reader: quoted fields, doubled quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const input = typeof text === 'string' ? text.replace(/^\uFEFF/, '') : '';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i += ch === '\r' && input[i + 1] === '\n' ? 2 : 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
    i += 1;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  while (rows.length > 0) {
    const last = rows[rows.length - 1] as string[];
    if (last.length === 1 && last[0] === '') rows.pop();
    else break;
  }
  return rows;
}

function escapeField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function stringifyCsv(rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return '';
  return `${rows.map((row) => row.map(escapeField).join(',')).join('\n')}\n`;
}

/** Header hint first, then the first column that looks like addresses. */
export function findEmailColumn(header: readonly string[], dataRows: readonly string[][]): number {
  for (let i = 0; i < header.length; i += 1) {
    const name = (header[i] ?? '').trim();
    if (/^e[-_ ]?mail([-_ ]?address)?$/i.test(name)) return i;
  }
  for (let i = 0; i < header.length; i += 1) {
    const name = (header[i] ?? '').trim();
    if (HEADER_HINT.test(name)) return i;
  }
  for (let i = 0; i < header.length; i += 1) {
    const cells = dataRows.map((row) => (row[i] ?? '').trim()).filter((cell) => cell.length > 0);
    if (cells.length === 0) continue;
    const matching = cells.filter((cell) => EMAIL_LIKE.test(cell)).length;
    if (matching / cells.length >= 0.6) return i;
  }
  return -1;
}

export interface CsvVerifyOptions extends VerifyManyOptions {
  /** Force a column by header name (case-insensitive). */
  column?: string;
}

export type CsvVerifyResult =
  | {
      ok: true;
      column: string;
      header: string[];
      /** One entry per row that carried an address. */
      results: VerifyResult[];
      summary: StatusCounts;
      /** Input CSV with the result columns appended. */
      csv: string;
      rows: number;
    }
  | { ok: false; error: 'empty_csv' | 'no_email_column'; header: string[] };

/**
 * Verify the email column of a CSV and append result columns.
 * Files without a recognisable email column return `ok: false`.
 */
export async function verifyCsv(
  csvText: string,
  options: CsvVerifyOptions = {},
): Promise<CsvVerifyResult> {
  const rows = parseCsv(csvText);
  if (rows.length === 0) return { ok: false, error: 'empty_csv', header: [] };

  const header = rows[0] as string[];
  const dataRows = rows.slice(1);

  let index = -1;
  if (options.column !== undefined) {
    const wanted = options.column.trim().toLowerCase();
    index = header.findIndex((name) => name.trim().toLowerCase() === wanted);
  }
  if (index < 0) index = findEmailColumn(header, dataRows);
  if (index < 0) return { ok: false, error: 'no_email_column', header };

  const addresses: string[] = [];
  for (const row of dataRows) {
    const value = (row[index] ?? '').trim();
    if (value.length > 0) addresses.push(value);
  }

  const unique = [...new Set(addresses)];
  const verified = await verifyEmails(unique, options);
  const byEmail = new Map<string, VerifyResult>();
  for (const result of verified) byEmail.set(result.email.trim(), result);

  const output: string[][] = [[...header, ...CSV_RESULT_COLUMNS]];
  const results: VerifyResult[] = [];
  for (const row of dataRows) {
    const value = (row[index] ?? '').trim();
    const result = value.length === 0 ? undefined : byEmail.get(value);
    if (result !== undefined) results.push(result);
    output.push([
      ...header.map((_, columnIndex) => row[columnIndex] ?? ''),
      result?.status ?? '',
      result?.reasons.join('|') ?? '',
      result?.normalized ?? '',
      result?.suggestion ?? '',
    ]);
  }

  return {
    ok: true,
    column: header[index] ?? `column_${index}`,
    header: [...header],
    results,
    summary: countStatuses(results),
    csv: stringifyCsv(output),
    rows: dataRows.length,
  };
}
