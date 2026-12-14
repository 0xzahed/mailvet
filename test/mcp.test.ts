import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createVerimailServer } from '../src/mcp/server.js';

interface Connection {
  client: Client;
  close(): Promise<void>;
}

const open: Connection[] = [];

async function connect(): Promise<Client> {
  const server = createVerimailServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: 'verimail-test', version: '0.0.0' });
  await client.connect(clientTransport);

  open.push({
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  });
  return client;
}

function payload(result: CallToolResult): Record<string, unknown> {
  const block = result.content.find((entry) => entry.type === 'text');
  if (block === undefined || block.type !== 'text') throw new Error('no text content');
  return JSON.parse(block.text) as Record<string, unknown>;
}

afterEach(async () => {
  while (open.length > 0) {
    const connection = open.pop();
    await connection?.close();
  }
});

describe('FR-14 MCP server', () => {
  it('exposes both tools as read-only', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).sort();
    expect(names).toEqual(['verify_email', 'verify_emails']);

    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.openWorldHint).toBe(true);
      expect(tool.description).toMatch(/does not prove|not prove/i);
    }
  });

  it('verify_email returns one result', async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: 'verify_email',
      arguments: { email: 'abu@yahooo.com', checkDns: false },
    })) as CallToolResult;

    const body = payload(result);
    expect(body.status).toBe('risky');
    expect(body.suggestion).toBe('abu@yahoo.com');
    expect(body.reasons).toContain('possible_typo');
  });

  it('verify_emails returns a per-status summary', async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: 'verify_emails',
      arguments: {
        emails: ['abu@acme.io', 'info@acme.io', 'nope'],
        checkDns: false,
      },
    })) as CallToolResult;

    const body = payload(result) as {
      summary: Record<string, number>;
      results: unknown[];
    };
    expect(body.results).toHaveLength(3);
    expect(body.summary).toEqual({ total: 3, invalid: 1, risky: 1, unknown: 0, likely_valid: 1 });
  });

  it('accepts CSV and returns it with result columns', async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: 'verify_emails',
      arguments: {
        csv: 'name,email\nAbu,abu@acme.io\n',
        checkDns: false,
      },
    })) as CallToolResult;

    const body = payload(result) as { csv: string; column: string };
    expect(body.column).toBe('email');
    expect(body.csv.split('\n')[0]).toBe(
      'name,email,verimail_status,verimail_reasons,verimail_normalized,verimail_suggestion',
    );
  });

  it('fails helpfully when neither emails nor csv is passed', async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: 'verify_emails',
      arguments: {},
    })) as CallToolResult;

    expect(result.isError).toBe(true);
    const block = result.content[0];
    expect(block?.type).toBe('text');
    if (block?.type === 'text') expect(block.text).toMatch(/emails.*or.*csv/i);
  });

  it('rejects more than 100 addresses', async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: 'verify_emails',
      arguments: {
        emails: Array.from({ length: 101 }, (_, i) => `u${i}@acme.io`),
        checkDns: false,
      },
    })) as CallToolResult;

    expect(result.isError).toBe(true);
    const block = result.content[0];
    expect(block?.type).toBe('text');
    if (block?.type === 'text') expect(block.text).toMatch(/100/);
  });

  it('rejects a CSV with more than 100 rows', async () => {
    const client = await connect();
    const rows = ['email', ...Array.from({ length: 101 }, (_, i) => `u${i}@acme.io`)].join('\n');
    const result = (await client.callTool({
      name: 'verify_emails',
      arguments: { csv: rows, checkDns: false },
    })) as CallToolResult;

    expect(result.isError).toBe(true);
  });
});
