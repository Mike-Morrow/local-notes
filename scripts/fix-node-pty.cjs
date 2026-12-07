// npm drops the execute bit on node-pty's spawn-helper, which makes every terminal fail with
// "posix_spawnp failed". Put it back after install.
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds');
if (fs.existsSync(dir)) {
  for (const arch of fs.readdirSync(dir)) {
    const helper = path.join(dir, arch, 'spawn-helper');
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
  }
}
