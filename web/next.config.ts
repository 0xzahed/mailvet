import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

// Pin the workspace root to this package: a parent directory with its own
// lockfile otherwise makes Turbopack guess (and warns about it).
const root = path.dirname(fileURLToPath(import.meta.url));

const config: NextConfig = {
  // The Go service is the only backend; nothing else is proxied.
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  turbopack: { root },
};

export default config;
