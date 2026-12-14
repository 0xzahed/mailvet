#!/usr/bin/env node
/**
 * verimail CLI.
 *
 * stdout carries only the result (JSON, or CSV with `--csv`). Diagnostics go
 * to stderr. Exit codes: 0 ok, 1 usage/IO problem, 2 at least one invalid.
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verifyCsv } from './csv.js';
import { packageVersion } from './version.js';
import { verifyEmails } from './verify.js';
import type { VerifyManyOptions } from './types.js';

const USAGE = `verimail ${packageVersion()} — check email addresses without sending mail

Usage
  verimail [options] <email> [email...]
  verimail [options] --csv <file|-> 

Options
  --no-dns             skip DNS checks (syntax, disposable, role, typo only)
  --domain-age         look up registration date over RDAP; < 30 days is risky
  --csv <file|->       read a CSV, append verimail_* columns, print CSV
  --out <file>         write the result to a file instead of stdout
  --concurrency <n>    parallel DNS lookups (default 10, max 100)
  --timeout <ms>       per-query DNS timeout (default 5000)
  -h, --help           show this help
  -v, --version        print the version

Output
  JSON array, one object per address, in input order.

Exit codes
  0  every address is at least risky/unknown
  1  no email given, bad flag, or unreadable file
  2  at least one address is invalid

Statuses
  invalid       mail cannot be delivered (bad syntax, no mail server, null MX)
  risky         deliverable, but sending is a risk (disposable, role, typo, new domain)
  unknown       DNS gave no answer, so nothing can be claimed
  likely_valid  every check passed — this is NOT proof the mailbox exists
`;

interface CliOptions {
  checkDns: boolean;
  domainAge: boolean;
  emails: string[];
  csv?: string;
  out?: string;
  concurrency?: number;
  timeoutMs?: number;
  help: boolean;
  version: boolean;
}

class UsageError extends Error {}

function takeValue(args: string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new UsageError(`${flag} needs a value`);
  }
  return value;
}

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    checkDns: true,
    domainAge: false,
    emails: [],
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === '--') {
      options.emails.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '-h' || arg === '--help') {
      options.help = true;
      continue;
    }
    if (arg === '-v' || arg === '--version') {
      options.version = true;
      continue;
    }
    if (arg === '--no-dns') {
      options.checkDns = false;
      continue;
    }
    if (arg === '--domain-age') {
      options.domainAge = true;
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const inline = eq === -1 ? undefined : arg.slice(eq + 1);

    if (flag === '--csv') {
      options.csv = inline ?? takeValue(argv, i, flag);
      if (inline === undefined) i += 1;
      continue;
    }
    if (flag === '--out') {
      options.out = inline ?? takeValue(argv, i, flag);
      if (inline === undefined) i += 1;
      continue;
    }
    if (flag === '--concurrency') {
      const raw = inline ?? takeValue(argv, i, flag);
      if (inline === undefined) i += 1;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) throw new UsageError('--concurrency must be a positive number');
      options.concurrency = Math.floor(parsed);
      continue;
    }
    if (flag === '--timeout') {
      const raw = inline ?? takeValue(argv, i, flag);
      if (inline === undefined) i += 1;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) throw new UsageError('--timeout must be a positive number');
      options.timeoutMs = Math.floor(parsed);
      continue;
    }
    if (arg.startsWith('-')) throw new UsageError(`unknown option ${arg}`);
    options.emails.push(arg);
  }

  return options;
}

export async function run(argv: string[]): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`verimail: ${message}\n\n${USAGE}`);
    return 1;
  }

  if (options.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }

  const verifyOptions: VerifyManyOptions = { checkDns: options.checkDns };
  if (options.domainAge) verifyOptions.checkDomainAge = true;
  if (options.concurrency !== undefined) verifyOptions.concurrency = options.concurrency;
  if (options.timeoutMs !== undefined) verifyOptions.timeoutMs = options.timeoutMs;

  if (options.csv !== undefined) {
    let text: string;
    try {
      text = options.csv === '-' ? readFileSync(0, 'utf8') : readFileSync(options.csv, 'utf8');
    } catch {
      process.stderr.write(`verimail: cannot read ${options.csv}\n`);
      return 1;
    }

    const result = await verifyCsv(text, verifyOptions);
    if (!result.ok) {
      const reason = result.error === 'empty_csv' ? 'the CSV is empty' : 'no email column found';
      process.stderr.write(`verimail: ${reason}\n`);
      return 1;
    }

    if (options.out !== undefined) {
      writeFileSync(options.out, result.csv);
      process.stdout.write(`${JSON.stringify(result.summary)}\n`);
    } else {
      process.stdout.write(result.csv);
    }
    return result.summary.invalid > 0 ? 2 : 0;
  }

  if (options.emails.length === 0) {
    process.stderr.write(USAGE);
    return 1;
  }

  const results = await verifyEmails(options.emails, verifyOptions);
  const json = `${JSON.stringify(results, null, 2)}\n`;
  if (options.out !== undefined) writeFileSync(options.out, json);
  else process.stdout.write(json);

  return results.some((result) => result.status === 'invalid') ? 2 : 0;
}

/** Only start the CLI when this file is the process entry point. */
function isDirectInvocation(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  process.exitCode = await run(process.argv.slice(2));
}
