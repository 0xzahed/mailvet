/**
 * verimail MCP server (stdio).
 *
 * Both tools are read-only: no mail is sent, no state is written. Only the
 * domain part ever reaches DNS.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { verifyCsv } from '../csv.js';
import { packageVersion } from '../version.js';
import { countStatuses, verifyEmail, verifyEmails } from '../verify.js';
import type { VerifyManyOptions, VerifyResult } from '../types.js';

export const MAX_BATCH = 100;

const ACCURACY_NOTE =
  'Passing every check does not prove the mailbox exists: only SMTP can test that, ' +
  'and it is unreliable for Gmail, Outlook and catch-all domains.';

const TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

function text(payload: unknown): { content: [{ type: 'text'; text: string }] } {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

function failure(message: string): {
  content: [{ type: 'text'; text: string }];
  isError: true;
} {
  return { content: [{ type: 'text', text: message }], isError: true };
}

export function createVerimailServer(): McpServer {
  const server = new McpServer(
    { name: 'verimail', version: packageVersion() },
    {
      instructions:
        'Check whether an email address is safe to send to. ' +
        'No mail is sent and SMTP is never used. ' +
        ACCURACY_NOTE,
    },
  );

  server.registerTool(
    'verify_email',
    {
      title: 'Verify one email address',
      description:
        'Check one address: syntax, MX/A records, null MX, disposable domain, role account ' +
        'and likely typos. Returns status (invalid | risky | unknown | likely_valid), every ' +
        `reason, and a suggested correction when a typo is suspected. ${ACCURACY_NOTE}`,
      inputSchema: {
        email: z.string().describe('The address to check, e.g. abu@example.com'),
        checkDns: z
          .boolean()
          .optional()
          .describe('Set false for an offline check (syntax, disposable, role, typo). Default true.'),
      },
      annotations: TOOL_ANNOTATIONS,
    },
    async ({ email, checkDns }) => {
      const options = checkDns === undefined ? {} : { checkDns };
      return text(await verifyEmail(email, options));
    },
  );

  server.registerTool(
    'verify_emails',
    {
      title: 'Verify a batch of email addresses',
      description:
        `Check 1-${MAX_BATCH} addresses in one call, or pass CSV text and get it back with ` +
        'verimail_status / verimail_reasons / verimail_normalized / verimail_suggestion ' +
        `columns appended. Returns every result plus a per-status summary. ${ACCURACY_NOTE}`,
      inputSchema: {
        emails: z
          .array(z.string())
          .min(1)
          .max(MAX_BATCH)
          .optional()
          .describe(`Addresses to check (max ${MAX_BATCH}). Omit when passing csv.`),
        csv: z
          .string()
          .optional()
          .describe('CSV text. The email column is detected automatically (max 100 data rows).'),
        checkDns: z.boolean().optional().describe('Default true.'),
      },
      annotations: TOOL_ANNOTATIONS,
    },
    async ({ emails, csv, checkDns }) => {
      const options: VerifyManyOptions = {};
      if (checkDns !== undefined) options.checkDns = checkDns;

      if (csv !== undefined && csv.trim().length > 0) {
        const parsed = await verifyCsv(csv, options);
        if (!parsed.ok) {
          return failure(
            parsed.error === 'empty_csv'
              ? 'The CSV is empty.'
              : 'No email column found in the CSV header or values.',
          );
        }
        if (parsed.rows > MAX_BATCH) {
          return failure(`CSV has ${parsed.rows} rows; the limit is ${MAX_BATCH}. Split the file.`);
        }
        return text({
          summary: { total: parsed.results.length, ...parsed.summary },
          column: parsed.column,
          results: parsed.results,
          csv: parsed.csv,
        });
      }

      if (emails === undefined || emails.length === 0) {
        return failure('Pass either `emails` (1-100 addresses) or `csv`.');
      }
      if (emails.length > MAX_BATCH) {
        return failure(`Too many addresses (${emails.length}); the limit is ${MAX_BATCH}.`);
      }

      const results: VerifyResult[] = await verifyEmails(emails, options);
      return text({ summary: { total: results.length, ...countStatuses(results) }, results });
    },
  );

  return server;
}
