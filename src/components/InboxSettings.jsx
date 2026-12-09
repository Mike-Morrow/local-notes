// Email inbox settings (desktop app): emails sent to a Fastmail address are appended to one page.
// The work happens in the desktop app (electron/inbox.js); this is just the settings and status.

import { useEffect, useMemo, useState } from 'react';

const native = typeof window !== 'undefined' ? window.localNotesNative?.inbox : null;
export const inboxAvailable = !!native;

const emailish = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim());
const baseName = (p) => String(p || '').replace(/\/+$/, '').split('/').pop();

function ago(iso) {
  if (!iso) return 'never';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const LABELS = {
  off: 'Off',
  ok: 'Working',
  checking: 'Checking…',
  offline: 'Retrying',
  'needs-token': 'Needs a token',
  setup: 'Needs setup',
  error: 'Needs attention',
};

export default function InboxSettings({ currentVault, onOpenPage, onOpenVault, onClose }) {
  const [data, setData] = useState(null); // { settings, status, vaults, hasToken }
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [tokenMsg, setTokenMsg] = useState(null); // { ok, text }
  const [sender, setSender] = useState('');
  const [busy, setBusy] = useState('');
  const [saved, setSaved] = useState(false);

  const load = (d) => {
    setData(d);
    setForm({ ...d.settings, vault: d.settings.vault || currentVault || d.vaults[0] || '' });
    setStatus(d.status);
  };
  useEffect(() => {
    native?.get().then(load);
    return native?.onStatus(setStatus);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Re-render "x min ago" now and then.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const problems = useMemo(() => {
    if (!form) return [];
    const p = [];
    if (!emailish(form.alias)) p.push('the address to collect from');
    if (!form.senders.some(emailish)) p.push('at least one address you send from');
    if (!form.vault) p.push('a vault');
    return p;
  }, [form]);

  if (!native) return null;
  if (!form) return null;

  const set = (patch) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const addSender = () => {
    const v = sender.trim();
    if (!emailish(v)) return;
    if (!form.senders.some((s) => s.toLowerCase() === v.toLowerCase())) set({ senders: [...form.senders, v] });
    setSender('');
  };

  const connect = async () => {
    setBusy('token');
    setTokenMsg(null);
    const r = await native.setToken(token);
    setBusy('');
    if (!r.ok) return setTokenMsg({ ok: false, text: r.error });
    setToken('');
    setReplacing(false);
    setTokenMsg({ ok: true, text: `Connected${r.account ? ` as ${r.account}` : ''}.` });
    setData((d) => ({ ...d, hasToken: true }));
    setStatus(r.status);
  };
  const disconnect = async () => {
    const d = await native.clearToken();
    setData(d);
    setStatus(d.status);
    setTokenMsg(null);
  };
  const save = async (enabled = form.enabled) => {
    setBusy('save');
    const d = await native.save({ ...form, enabled, senders: sender.trim() && emailish(sender) ? [...form.senders, sender.trim()] : form.senders });
    setSender('');
    setBusy('');
    load(d);
    setSaved(true);
  };
  const checkNow = async () => {
    setBusy('check');
    const d = await native.check();
    setBusy('');
    setStatus(d.status);
  };

  const st = status || data.status;
  const tone = st.attention ? 'bad' : st.status === 'offline' ? 'warn' : st.status === 'ok' || st.status === 'checking' ? 'good' : 'off';
  const pageHere = st.pagePath && st.vault === currentVault;
  const showTokenInput = !data.hasToken || replacing;
  const dirty = JSON.stringify({ ...data.settings, vault: data.settings.vault || form.vault }) !== JSON.stringify(form);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal inbox-settings" role="dialog" aria-label="Email inbox">
        <div className="secrets-head">
          <h2>Email inbox</h2>
          <span className="topbar-spacer" />
          <button className="history-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <p className="muted inbox-intro">
          Email an idea from your phone and it's added to a page here. Fastmail keeps the emails until this app is open, so nothing is lost while
          your Mac is off.
        </p>

        {data.settings.enabled && (
          <div className={`inbox-status ${tone}`} role="status">
            <span className="inbox-dot" />
            <div className="inbox-status-text">
              <strong>{LABELS[st.status] || st.status}</strong>
              {st.message && <span> — {st.message}</span>}
              <div className="inbox-status-meta">
                Last checked {ago(st.lastCheckAt)} · {st.importedCount || 0} added in total
                {st.account ? ` · ${st.account}` : ''}
              </div>
            </div>
            <div className="inbox-status-actions">
              <button className="btn" onClick={checkNow} disabled={busy === 'check' || st.status === 'checking'}>
                {busy === 'check' ? 'Checking…' : 'Check now'}
              </button>
              {st.pagePath &&
                (pageHere ? (
                  <button className="btn" onClick={() => onOpenPage(st.pagePath)}>
                    Open page
                  </button>
                ) : (
                  <button className="btn" onClick={() => onOpenVault(st.vault)} title={st.vault}>
                    Open {baseName(st.vault)}
                  </button>
                ))}
            </div>
          </div>
        )}

        <section className="inbox-section">
          <h3>1. Connect Fastmail</h3>
          {!showTokenInput ? (
            <div className="inbox-row">
              <span className="inbox-connected">✓ Connected{st.account ? ` as ${st.account}` : ''}</span>
              <span className="topbar-spacer" />
              <button className="btn" onClick={() => setReplacing(true)}>
                Replace token
              </button>
              <button className="btn danger-text" onClick={disconnect}>
                Disconnect
              </button>
            </div>
          ) : (
            <>
              <div className="inbox-row">
                <input
                  className="inbox-input grow"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Paste a Fastmail API token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && token.trim() && connect()}
                />
                <button className="btn primary" onClick={connect} disabled={!token.trim() || busy === 'token'}>
                  {busy === 'token' ? 'Checking…' : 'Connect'}
                </button>
                {replacing && (
                  <button className="btn" onClick={() => setReplacing(false)}>
                    Cancel
                  </button>
                )}
              </div>
              <p className="inbox-help">
                In Fastmail: Settings → Privacy &amp; Security → API tokens → New. Give it <b>Mail</b> access (read and write). It's stored in your Mac's
                Keychain.
              </p>
            </>
          )}
          {tokenMsg && !tokenMsg.ok && <p className="inbox-msg bad">{tokenMsg.text}</p>}
        </section>

        <section className="inbox-section">
          <h3>2. Which emails</h3>
          <label className="inbox-field">
            <span>Collect emails sent to</span>
            <input className="inbox-input" placeholder="ideas@yourdomain.com" value={form.alias} onChange={(e) => set({ alias: e.target.value })} />
          </label>
          <div className="inbox-field">
            <span>Only from these addresses (yours)</span>
            <div className="inbox-chips">
              {form.senders.map((s) => (
                <span key={s} className="inbox-chip">
                  {s}
                  <button aria-label={`Remove ${s}`} title="Remove" onClick={() => set({ senders: form.senders.filter((x) => x !== s) })}>
                    ×
                  </button>
                </span>
              ))}
              <input
                className="inbox-chip-input"
                placeholder={form.senders.length ? 'Add another…' : 'you@icloud.com'}
                value={sender}
                onChange={(e) => setSender(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addSender();
                  }
                }}
                onBlur={addSender}
              />
            </div>
            <small className="inbox-help">Emails from anyone else are ignored, so spam never lands in your notes.</small>
          </div>
        </section>

        <section className="inbox-section">
          <h3>3. Where they go</h3>
          <div className="inbox-grid">
            <label className="inbox-field">
              <span>Vault</span>
              <select className="inbox-input" value={form.vault} onChange={(e) => set({ vault: e.target.value })}>
                {data.vaults.map((v) => (
                  <option key={v} value={v} title={v}>
                    {baseName(v)}
                    {v === currentVault ? ' (open now)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="inbox-field">
              <span>Page</span>
              <input className="inbox-input" value={form.page} onChange={(e) => set({ page: e.target.value })} />
            </label>
          </div>
          <div className="inbox-grid">
            <div className="inbox-field">
              <span>Newest notes go at the</span>
              <div className="inbox-seg">
                {['bottom', 'top'].map((v) => (
                  <button key={v} className={form.order === v ? 'active' : ''} onClick={() => set({ order: v })}>
                    {v === 'bottom' ? 'Bottom' : 'Top'}
                  </button>
                ))}
              </div>
            </div>
            <div className="inbox-field">
              <span>After adding an email</span>
              <div className="inbox-seg">
                <button className={form.afterImport === 'move' ? 'active' : ''} onClick={() => set({ afterImport: 'move' })} title='Files it in an "Imported to Local Notes" folder in Fastmail'>
                  Move to “Imported”
                </button>
                <button className={form.afterImport === 'read' ? 'active' : ''} onClick={() => set({ afterImport: 'read' })}>
                  Just mark read
                </button>
              </div>
            </div>
          </div>
          <small className="inbox-help">If you rename or move the page, new notes follow it. If you delete it, it's made again.</small>
        </section>

        {st.skipped?.length > 0 && (
          <section className="inbox-section">
            <h3>Recently skipped</h3>
            <ul className="inbox-skipped">
              {st.skipped.map((s, i) => (
                <li key={i}>
                  <span className="inbox-skip-from">{s.from}</span> {s.subject ? `“${s.subject}”` : ''} — <span className="muted">{s.reason}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="inbox-footer">
          {problems.length > 0 && <span className="inbox-msg bad">Still needed: {problems.join(', ')}.</span>}
          {saved && !dirty && !problems.length && <span className="inbox-msg good">Saved.</span>}
          <span className="topbar-spacer" />
          {data.settings.enabled ? (
            <>
              <button className="btn" onClick={() => save(false)} disabled={!!busy}>
                Turn off
              </button>
              <button className="btn primary" onClick={() => save(true)} disabled={!!busy || !dirty || problems.length > 0}>
                Save
              </button>
            </>
          ) : (
            <button className="btn primary" onClick={() => save(true)} disabled={!!busy || problems.length > 0 || !data.hasToken} title={!data.hasToken ? 'Connect Fastmail first' : ''}>
              Turn on
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
