/**
 * End-to-end smoke test for the built binaries: `node dist/mcp.js` over real
 * stdio, exactly as an MCP client would launch it.
 *
 * Run manually after `npm run build`:
 *   node scripts/smoke-mcp.mjs
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [new URL('../dist/mcp.js', import.meta.url).pathname],
  env: { ...process.env, NODE_ENV: 'production' },
});

const client = new Client({ name: 'verimail-smoke', version: '0.0.0' });
await client.connect(transport);

const { tools } = await client.listTools();
console.log('tools:', tools.map((tool) => tool.name).join(', '));

const single = await client.callTool({
  name: 'verify_email',
  arguments: { email: 'abu@yahooo.com', checkDns: false },
});
console.log('verify_email:', single.content[0]?.text?.slice(0, 120).replace(/\s+/g, ' '));

const batch = await client.callTool({
  name: 'verify_emails',
  arguments: { emails: ['abu@acme.io', 'nope'], checkDns: false },
});
const summary = JSON.parse(batch.content[0]?.text ?? '{}').summary;
console.log('verify_emails summary:', JSON.stringify(summary));

await client.close();
console.log('smoke: ok');
