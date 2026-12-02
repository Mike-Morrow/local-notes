// Local Notes server (command line).
//
//   node server/index.js [path/to/vault] [--open]
//   PORT=5000 node server/index.js

import { spawn } from 'node:child_process';
import { startServer } from './app.js';

const args = process.argv.slice(2);
const shouldOpen = args.includes('--open');
const cliVault = args.find((a) => !a.startsWith('--'));
const PORT = Number(process.env.PORT) || 4747;

try {
  const server = await startServer({ port: PORT, vault: cliVault, createVault: true });
  console.log(`\n  Local Notes is running at ${server.url}`);
  console.log(server.vault() ? `  Vault: ${server.vault()}\n` : '  No vault open yet — choose one in the browser.\n');
  if (shouldOpen && process.platform === 'darwin') spawn('open', [server.url], { stdio: 'ignore', detached: true }).unref();
} catch (e) {
  console.error(`[local-notes] could not listen on port ${PORT}: ${e.message}`);
  process.exit(1);
}
