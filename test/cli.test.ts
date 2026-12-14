import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseArgs, run } from '../src/cli.js';

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  });
  return {
    out,
    err,
    restore() {
      stdout.mockRestore();
      stderr.mockRestore();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('FR-13 CLI arguments', () => {
  it('parses emails and defaults', () => {
    const options = parseArgs(['a@acme.io', 'b@acme.io']);
    expect(options.emails).toEqual(['a@acme.io', 'b@acme.io']);
    expect(options.checkDns).toBe(true);
  });

  it('parses --no-dns', () => {
    expect(parseArgs(['--no-dns', 'a@acme.io']).checkDns).toBe(false);
  });

  it('parses --csv and --out in both forms', () => {
    expect(parseArgs(['--csv', 'in.csv']).csv).toBe('in.csv');
    expect(parseArgs(['--csv=in.csv', '--out=out.csv'])).toMatchObject({
      csv: 'in.csv',
      out: 'out.csv',
    });
  });

  it('rejects an unknown flag', () => {
    expect(() => parseArgs(['--nope'])).toThrow(/unknown option/);
  });

  it('treats everything after -- as an address', () => {
    expect(parseArgs(['--', '--weird@acme.io']).emails).toEqual(['--weird@acme.io']);
  });
});

describe('FR-13 CLI output and exit codes', () => {
  it('prints a JSON array and exits 0', async () => {
    const io = capture();
    try {
      const code = await run(['--no-dns', 'abu@acme.io']);
      expect(code).toBe(0);
      const parsed = JSON.parse(io.out.join(''));
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed[0].status).toBe('likely_valid');
    } finally {
      io.restore();
    }
  });

  it('exits 2 when any address is invalid', async () => {
    const io = capture();
    try {
      const code = await run(['--no-dns', 'abu@acme.io', 'nope']);
      expect(code).toBe(2);
      const parsed = JSON.parse(io.out.join(''));
      expect(parsed[1].status).toBe('invalid');
    } finally {
      io.restore();
    }
  });

  it('exits 1 and prints usage when no address is given', async () => {
    const io = capture();
    try {
      expect(await run([])).toBe(1);
      expect(io.out.join('')).toBe('');
      expect(io.err.join('')).toMatch(/Usage/);
    } finally {
      io.restore();
    }
  });

  it('prints help and exits 0', async () => {
    const io = capture();
    try {
      expect(await run(['--help'])).toBe(0);
      expect(io.out.join('')).toMatch(/Usage/);
    } finally {
      io.restore();
    }
  });

  it('writes JSON to --out instead of stdout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verimail-'));
    const file = join(dir, 'result.json');
    const io = capture();
    try {
      expect(await run(['--no-dns', '--out', file, 'abu@acme.io'])).toBe(0);
      expect(io.out.join('')).toBe('');
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      expect(parsed[0].email).toBe('abu@acme.io');
    } finally {
      io.restore();
    }
  });

  it('verifies a CSV file and reports invalid rows with exit 2', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verimail-'));
    const file = join(dir, 'leads.csv');
    writeFileSync(file, 'name,email\nAbu,abu@acme.io\nBad,nope\n');

    const io = capture();
    try {
      expect(await run(['--no-dns', '--csv', file])).toBe(2);
      const csv = io.out.join('');
      expect(csv.split('\n')[0]).toMatch(/verimail_status/);
      expect(csv).toMatch(/invalid/);
    } finally {
      io.restore();
    }
  });

  it('exits 1 when the CSV file cannot be read', async () => {
    const io = capture();
    try {
      expect(await run(['--no-dns', '--csv', '/no/such/file.csv'])).toBe(1);
      expect(io.err.join('')).toMatch(/cannot read/);
    } finally {
      io.restore();
    }
  });
});
