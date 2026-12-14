#!/usr/bin/env node
/**
 * `verimail-mcp` — stdio entry point.
 *
 * Nothing but MCP protocol frames may reach stdout (NFR-7); logs go to stderr.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createVerimailServer } from './mcp/server.js';

async function main(): Promise<void> {
  const server = createVerimailServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('verimail-mcp ready on stdio\n');
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`verimail-mcp failed: ${message}\n`);
  process.exit(1);
});
