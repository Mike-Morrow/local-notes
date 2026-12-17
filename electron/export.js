// Export a page as PDF or HTML: the page sends a finished, self-contained HTML document; this asks
// where to save it and, for PDF, renders it in a hidden window and prints it to PDF.
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const FORMATS = {
  pdf: { ext: 'pdf', filter: { name: 'PDF', extensions: ['pdf'] } },
  html: { ext: 'html', filter: { name: 'Web page (HTML)', extensions: ['html'] } },
};

async function renderPdf(html) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'local-notes-export-'));
  const file = path.join(tmp, 'page.html');
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false, backgroundThrottling: false },
  });
  try {
    await fs.writeFile(file, html);
    await win.loadFile(file);
    return await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'Letter',
      margins: { marginType: 'none' }, // the page's own @page margins apply
      preferCSSPageSize: true,
    });
  } finally {
    win.destroy();
    fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

export function setupExport({ isAppUrl }) {
  // Automated tests save straight into this folder instead of asking.
  const testDir = process.env.LOCAL_NOTES_TEST_EXPORT_DIR || null;

  ipcMain.handle('export:page', async (e, { format, name, html } = {}) => {
    try {
      if (!isAppUrl(e.senderFrame?.url || e.sender.getURL())) throw new Error('Not allowed');
      const f = FORMATS[format];
      if (!f || typeof html !== 'string') throw new Error('Unknown export format');
      const base = String(name || 'Untitled').replace(/[/\\:]/g, '-').slice(0, 200) || 'Untitled';
      let target;
      if (testDir) target = path.join(testDir, `${base}.${f.ext}`);
      else {
        const win = BrowserWindow.fromWebContents(e.sender);
        const r = await dialog.showSaveDialog(win, {
          title: `Export as ${format.toUpperCase()}`,
          defaultPath: path.join(app.getPath('downloads'), `${base}.${f.ext}`),
          filters: [f.filter],
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        });
        if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
        target = r.filePath;
      }
      const data = format === 'pdf' ? await renderPdf(html) : html;
      await fs.writeFile(target, data);
      return { ok: true, path: target };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('export:reveal', (e, file) => {
    if (!isAppUrl(e.senderFrame?.url || e.sender.getURL()) || typeof file !== 'string') return false;
    shell.showItemInFolder(file);
    return true;
  });
}
