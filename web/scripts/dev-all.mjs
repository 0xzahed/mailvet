#!/usr/bin/env node
/**
 * Runs the Go API and the Next.js dev server together.
 *
 *   npm run dev:all
 *
 * The API is optional if you point GO_API_URL at a running service.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(scriptDir, '..');
const serverRoot = path.resolve(webRoot, '..', 'server');

const apiPort = process.env.API_PORT ?? '8080';
const webPort = process.env.WEB_PORT ?? '3000';

const children = [];
let shuttingDown = false;

function pipe(label, child) {
  for (const [stream, sink] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ]) {
    readline.createInterface({ input: stream }).on('line', (line) => {
      sink.write(`\x1b[2m[${label}]\x1b[0m ${line}\n`);
    });
  }
}

function start(label, command, args, cwd, env) {
  const child = spawn(command, args, {
    cwd,
    env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  children.push(child);
  pipe(label, child);

  child.on('error', (error) => {
    if (error.code === 'ENOENT') {
      console.error(
        `\n[${label}] could not run "${command}". ` +
          (label === 'api'
            ? 'Install Go 1.23+ or start the API yourself and set GO_API_URL.'
            : 'Run "npm install" in web/ first.'),
      );
      shutdown(1);
      return;
    }
    console.error(`[${label}] ${error.message}`);
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`\n[${label}] stopped (${signal ?? `exit ${code}`}). Shutting the rest down.`);
    shutdown(code ?? 1);
  });

  return child;
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      if (process.platform === 'win32') {
        child.kill();
      } else {
        process.kill(-child.pid, 'SIGTERM');
      }
    } catch {
      // already gone
    }
  }
  setTimeout(() => process.exit(code), 200).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

start('api', 'go', ['run', './cmd/server'], serverRoot, {
  ...process.env,
  PORT: apiPort,
  // The API is only reachable through this dev proxy, so believe the
  // X-Real-IP header the Next route handlers set.
  TRUST_PROXY: 'true',
});

start(
  'web',
  process.execPath,
  [path.join(webRoot, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '-p', webPort],
  webRoot,
  process.env,
);
