// `notes-comment`: lets Claude Code (or you) leave comments on a page from the Local Notes terminal.
// Runs with the app's own runtime (ELECTRON_RUN_AS_NODE) and talks to the running app's local server.
'use strict';

// Which vault (or loose file) the terminal's window is on, so the app answers for the right one.
const target = () =>
  process.env.LOCAL_NOTES_SINGLE
    ? { 'x-file': encodeURIComponent(process.env.LOCAL_NOTES_SINGLE) }
    : { 'x-vault': encodeURIComponent(process.env.LOCAL_NOTES_VAULT || '') };

const path = require('node:path');

const HELP = `notes-comment: comments on Local Notes pages (shown beside the page, never inside the Markdown).

  notes-comment add [page] --quote "<exact phrase from the page>" --text "<comment>"
  notes-comment list [page] [--all]          open comments and their replies (--all: resolved too)
  notes-comment reply <id> [page] --text "<reply>"
  notes-comment resolve <id> [page]

[page] is the page's .md file (relative to the vault or absolute). Leave it out to use the page the
terminal was opened on.
--quote pins the comment to that text: copy a short phrase (a few words, from one paragraph) exactly
as it appears in the file. It must appear only once on the page; if it's ambiguous, quote more.
The comment never changes the page itself.`;

function fail(msg, code = 1) {
  process.stderr.write(`notes-comment: ${msg}\n`);
  process.exit(code);
}

function parse(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--all') opts.all = true;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) opts[a.slice(2, eq)] = a.slice(eq + 1);
      else {
        if (i + 1 >= argv.length) fail(`${a} needs a value`);
        opts[a.slice(2)] = argv[++i];
      }
    } else pos.push(a);
  }
  return { pos, opts };
}

function pagePath(arg) {
  const vault = process.env.LOCAL_NOTES_VAULT;
  if (!vault) fail('run this from the Local Notes terminal (LOCAL_NOTES_VAULT is not set).');
  let p = arg || process.env.LOCAL_NOTES_PAGE;
  if (!p) fail('which page? Give the page\'s .md file (the terminal wasn\'t opened on a page).');
  if (!/\.md$/i.test(p)) p += '.md';
  const root = path.resolve(vault);
  const candidates = [path.resolve(process.cwd(), p), path.resolve(root, p)];
  for (const abs of candidates) {
    if (abs.startsWith(root + path.sep)) return path.relative(root, abs).split(path.sep).join('/');
  }
  fail(`that page isn't in the vault: ${p}`);
}

async function call(body) {
  const base = process.env.LOCAL_NOTES_URL;
  if (!base) fail('run this from the Local Notes terminal (LOCAL_NOTES_URL is not set).');
  let res;
  try {
    res = await fetch(`${base}/api/comments`, { method: 'POST', headers: { 'content-type': 'application/json', ...target() }, body: JSON.stringify(body) });
  } catch {
    fail('could not reach the Local Notes app. Is it still running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(data.error || `the app said ${res.status}`);
  return data;
}

async function list(page, all) {
  const base = process.env.LOCAL_NOTES_URL;
  if (!base) fail('run this from the Local Notes terminal (LOCAL_NOTES_URL is not set).');
  let res;
  try {
    res = await fetch(`${base}/api/comments?path=${encodeURIComponent(page)}`, { headers: target() });
  } catch {
    fail('could not reach the Local Notes app. Is it still running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(data.error || `the app said ${res.status}`);
  return (data.comments || []).filter((c) => all || !c.resolved);
}

const who = (a) => (a === 'claude' ? 'Claude' : 'You');
const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const indent = (s, pad) => String(s).split('\n').map((l) => pad + l).join('\n');

(async () => {
  const { pos, opts } = parse(process.argv.slice(2));
  const cmd = pos.shift();
  if (opts.help || !cmd || cmd === 'help') {
    process.stdout.write(HELP + '\n');
    process.exit(cmd || opts.help ? 0 : 1);
  }

  if (cmd === 'add') {
    if (pos.length > 1) fail('too many arguments. Put the quote and comment in --quote "…" and --text "…".');
    if (!opts.quote) fail('--quote is required (a short phrase copied exactly from the page).');
    if (!opts.text) fail('--text is required (the comment).');
    const page = pagePath(pos[0]);
    const { result } = await call({ path: page, op: 'add', quote: opts.quote, text: opts.text, author: 'claude' });
    process.stdout.write(`Added comment ${result.id} on "${result.quote}" in ${page}\n`);
  } else if (cmd === 'list') {
    const page = pagePath(pos[0]);
    const items = await list(page, opts.all);
    if (!items.length) {
      process.stdout.write(`No ${opts.all ? '' : 'open '}comments on ${page}\n`);
      return;
    }
    const out = [`${items.length} ${opts.all ? '' : 'open '}comment${items.length === 1 ? '' : 's'} on ${page}`, ''];
    for (const c of items) {
      out.push(`[${c.id}] ${who(c.author)} · ${when(c.created)}${c.resolved ? ' · resolved' : ''}`);
      out.push(`  on: "${c.quote}"`);
      out.push(indent(c.text, '  '));
      for (const r of c.replies || []) out.push(indent(`↳ ${who(r.author)} (${when(r.created)}): ${r.text}`, '  '));
      out.push('');
    }
    process.stdout.write(out.join('\n'));
  } else if (cmd === 'reply') {
    const id = pos.shift();
    if (!id) fail('which comment? notes-comment reply <id> --text "…" (ids are shown by notes-comment list).');
    if (!opts.text) fail('--text is required (the reply).');
    const page = pagePath(pos[0]);
    await call({ path: page, op: 'reply', id, text: opts.text, author: 'claude' });
    process.stdout.write(`Replied to ${id}\n`);
  } else if (cmd === 'resolve') {
    const id = pos.shift();
    if (!id) fail('which comment? notes-comment resolve <id> (ids are shown by notes-comment list).');
    const page = pagePath(pos[0]);
    await call({ path: page, op: 'resolve', id });
    process.stdout.write(`Resolved ${id}\n`);
  } else {
    fail(`unknown command "${cmd}". Run notes-comment --help.`);
  }
})().catch((e) => fail(e.message || String(e)));
