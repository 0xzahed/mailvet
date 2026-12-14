import type { NextConfig } from 'next';

const config: NextConfig = {
  // The Go service is the only backend; nothing else is proxied.
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
