# Local Notes

A Notion-style note-taking app that runs **entirely on your own computer**, in your browser.
Your notes are plain Markdown files in a folder you choose — an
[Obsidian](https://obsidian.md)-compatible vault — so they stay readable and portable forever.

- ✍️ **Notion-like editing** — `/` command menu, Markdown shortcuts, a Substack-style formatting toolbar
- 📁 **Pages and folders** — a sidebar that mirrors your vault on disk; nested sub-pages
- 🔗 **Page links** — type `@` or `[[` to link pages; renames update links everywhere
- 🖼️ **Images done right** — paste or drop, place side by side, resize and crop in place (non-destructive)
- 📊 **Tables** — add, delete and drag rows/columns; resize columns
- 🔄 **Works alongside Obsidian** — edits made in either app show up in the other
- 🔒 **Private by design** — no accounts, no cloud, no telemetry; the server only listens on `localhost`

> **Status:** a personal project, developed and tested on macOS with Chrome/Brave. It should also
> run on Windows and Linux (see [Platform notes](#platform-notes)).

---

## Contents

- [Quick start](#quick-start)
- [Desktop icon (macOS)](#desktop-icon-macos)
- [Using the app](#using-the-app)
- [How your notes are stored](#how-your-notes-are-stored)
- [Running, stopping and updating](#running-stopping-and-updating)
- [Platform notes](#platform-notes)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Privacy and security](#privacy-and-security)
- [License](#license)

---

## Quick start

**Requirements:** [Node.js](https://nodejs.org) 20 or newer (`node -v` to check) and a modern
browser (Chrome, Brave, Edge, Arc, Safari or Firefox).

```sh
git clone https://github.com/Mike-Morrow/local-notes.git
cd local-notes
npm install        # first time only
npm start          # builds the app and starts it at http://localhost:4747
```

On macOS `npm start` opens your browser automatically; elsewhere, open
**http://localhost:4747** yourself.

The first screen asks you to **choose a vault**: browse to an existing folder (an Obsidian vault
works as-is) or create a new one. The app remembers your recent vaults — click the vault name at
the top of the sidebar to switch. You can also open one directly:

```sh
npm start -- ~/Documents/My\ Notes
```

---

## Desktop icon (macOS)

Build a clickable **Local Notes** app for your Dock:

```sh
npm run make-launcher      # creates ~/Applications/Local Notes.app
```

Then drag **Local Notes** from `~/Applications` (Finder → ⇧⌘H → Applications) onto your Dock.

Clicking it:

1. starts the Local Notes server in the background if it isn't already running (~0.5 s), and
2. switches to your existing Local Notes browser tab, or opens one if there isn't one.

The first time, macOS asks to let **Local Notes** control your browser — choose **Allow** so it can
reuse the tab instead of opening a new one each time (works with Chrome, Brave, Edge, Vivaldi,
Chromium and Safari; other browsers just get a new tab). You can change this later in
**System Settings → Privacy & Security → Automation**.

The server keeps running until you log out, restart, or run `npm run stop`. It's tiny — about
50 MB of memory and 0% CPU while idle. If you move the project folder, run
`npm run make-launcher` again.

---

## Using the app

### Pages and folders

The sidebar mirrors your vault folder: 📁 **folders** expand and collapse when clicked, 📄 **pages**
open.

| To… | Do this |
|---|---|
| Create a page or folder | **New page** / **New folder** at the bottom of the sidebar (or the icons beside "Pages") |
| Create inside a folder | Hover the folder → **+** (new page), or **⋯** → New page / New folder |
| Rename a folder | Folder **⋯** → Rename |
| Rename a page | Edit the big title at the top of the page (the title *is* the file name) |
| Add a sub-page | Page **⋯** → Add sub-page, or type `/page` inside a page |
| Delete | **⋯** → Delete page / Delete folder (moved to the vault's `.trash`, never erased) |

Adding a sub-page to a page turns it into a folder holding the page and its sub-pages
(see [How your notes are stored](#how-your-notes-are-stored)).

### Tabs and windows

Pages and folders are ordinary links, so the usual browser gestures work everywhere — the
sidebar, breadcrumbs, folder pages and page links inside notes:

| Gesture | Opens |
|---|---|
| Click | here, in the current tab (clicking a folder in the sidebar expands it) |
| ⌘-click / Ctrl-click, or middle-click | in a new tab |
| ⌘⇧-click | in a new tab, and switches to it |
| ⇧-click | in a new window |
| Right-click | the browser's menu: *Open link in new tab / new window / incognito* |
| **⋯** menu → Open in new tab / Open in new window | same, from the sidebar |

A folder opened on its own shows a page listing what's inside, with New page / New folder
buttons. Each tab is titled after its page, so they're easy to tell apart.

Tabs keep each other up to date: edits, renames and deletions made in one tab (or in Obsidian)
show up in the others within a couple of seconds. If the same note is edited in two places at
once, the app never silently overwrites: the tab that's behind shows a banner to **Keep my
version** or **Load the other version**.

### Writing and formatting

- **Toolbar** (under the top bar): undo/redo, text style (normal, heading 1–3), bold, italic,
  strikethrough, inline code, link, quote, bulleted/numbered/check lists, code block, divider,
  image and table. Hover any button to see its shortcut.
- **`/` menu:** type `/` for headings, lists, to-dos, quotes, code, tables, dividers, images and
  sub-pages.
- **Markdown shortcuts** at the start of a line: `# ` `## ` `### ` headings, `- ` bullets,
  `1. ` numbers, `[] ` to-do, `> ` quote, ```` ``` ```` code block, `---` divider. Inline:
  `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``.
- **Keyboard:** ⌘B bold · ⌘I italic · ⌘⇧S strikethrough · ⌘E inline code · ⌘K link ·
  ⌘⌥1/2/3 headings · ⌘⌥0 normal text · ⌘⇧8 bullets · ⌘⇧7 numbers · ⌘⇧9 checklist ·
  ⌘⇧B quote · ⌘⌥C code block · ⌘Z / ⌘⇧Z undo/redo · ⌘S save now
  (use Ctrl instead of ⌘ on Windows/Linux).

Everything saves automatically about half a second after you stop typing.

### Links between pages

Type **`@`** or **`[[`** and pick a page (or create a new one). Links appear as page chips; click
one to open that page. Renaming or moving a page updates links to it across the whole vault.

### Images

- **Add:** paste (⌘V), drag files in, or use the toolbar / `/image`.
- **Side by side:** drag an image onto the left or right half of another image, or select an image
  and paste a new one. Images in a row share the same height.
- **Select:** click an image to select just that one (blue ring; the others fade). Click the
  "*N* images" badge to select the whole row.
- **Resize:** drag the handles on the left or right edge.
- **Crop:** the crop button in the image's toolbar → drag the handles → **Enter** or **Done**
  (**Esc** cancels). Crops never modify the original file.
- **Split a row:** drag an image out onto its own line, or use its "move to its own line" button.
- **Delete:** select and press **Delete**, or use the trash button.

### Tables

Insert with the toolbar or `/table`. **Tab** moves between cells. Hover a table for controls:

- **+** bars on the right and bottom add a column or row; the **trash icons** beside them delete
  the row/column containing the cursor (or the last one) — hovering one highlights what it will
  delete. The table icon at the top-right deletes the whole table.
- **Drag** the grip above a column or beside a row to move it; **click** the grip for insert and
  delete options. With a row or column selected, **Delete** removes it.
- **Drag a column border** to resize it.

Tables are saved as standard Markdown pipe tables, so the first row is always the header, and
cells hold text (line breaks inside a cell are stored as `<br>`).

---

## How your notes are stored

Everything is plain files in your vault folder:

```
My Vault/
├── Ideas.md                 ← a page
├── Trip/                    ← a folder
│   ├── Trip.md              ← the folder's own page ("folder note"), optional
│   └── Day 1.md             ← pages inside it
├── attachments/             ← images you add (hidden in the sidebar)
│   └── Pasted image 20261201133610.png
└── .trash/                  ← deleted pages and folders
    └── attachments/         ← recently removed images (see below)
```

**Each page** is a Markdown file with front matter the app manages for you. Any keys you add
yourself are left untouched, byte for byte:

```markdown
---
id: f09c341a-f420-4880-9214-b5d2676dd80b
created: 2026-12-01T13:36:07
updated: 2026-12-01T13:37:18
---
Day plan: [[Day 1]]

![|474](../attachments/a.png)<!--ln:crop=0.081,0.0648,0.6822,0.783--> ![|226](../attachments/b.png)

| Item | Qty |
| --- | --- |
| Socks | 3 |
```

Format details, all chosen to stay compatible with Obsidian:

- **Links** are `[[Page]]` (or `[[Folder/Page]]` when the name is ambiguous).
- **Images** are standard Markdown with Obsidian's `|width` syntax and paths relative to the page.
  Several images in one paragraph form a side-by-side row (Obsidian shows them side by side too).
- **Crops and table column widths** are stored in HTML comments (`<!--ln:…-->`) that Obsidian
  ignores, so Obsidian shows the uncropped image and default column widths.
- **Sub-pages:** adding the first sub-page to `Ideas.md` turns it into `Ideas/Ideas.md` (with image
  paths adjusted). Older layouts with `Ideas.md` *beside* an `Ideas/` folder are moved inside
  automatically when a vault opens.
- **Removed images:** when you remove an image from a page and no other page uses it, it moves to
  `.trash/attachments`. Undo (or pasting it elsewhere) brings it straight back; it is deleted for
  good after 7 days. Deleting a page never touches its images.

The app also stores a small settings file (recent vaults) at `~/.local-notes/config.json`, and the
desktop launcher writes its log to `~/.local-notes/server.log`.

---

## Running, stopping and updating

| Command | What it does |
|---|---|
| `npm start` | Build the app and start it (opens the browser on macOS) |
| `npm run serve` | Start without rebuilding or opening a browser (after a build) |
| `npm run build` | Build the web app into `dist/` |
| `npm run stop` | Stop a running Local Notes server (macOS/Linux) |
| `npm run make-launcher` | Create/refresh the macOS Dock app |

Use a different port with `PORT=5000 npm start`.

**Updating** to the latest version:

```sh
git pull
npm install
npm run build      # then restart: npm run stop && npm run serve (or click the Dock icon)
```

---

## Platform notes

- **macOS** — fully supported, including the Dock launcher.
- **Windows / Linux** — the app itself should work: run `npm start`, then open
  http://localhost:4747. The Dock launcher and `npm run stop` are macOS/Linux shell scripts; on
  Windows stop the server with Ctrl+C in its terminal. On Linux, live-updating from outside edits
  needs Node 20+ (for recursive file watching).

---

## Troubleshooting

**The page won't load / "This site can't be reached"** — the server isn't running. Click the Dock
icon or run `npm start`.

**"Port 4747 already in use"** — Local Notes (or something else) is already running there. Use the
running copy, run `npm run stop`, or pick another port: `PORT=4800 npm start`.

**The Dock icon opens a new tab every time** — allow Local Notes to control your browser in
**System Settings → Privacy & Security → Automation**.

**The Dock icon says "Local Notes could not start"** — see `~/.local-notes/server.log`. If you moved
the project folder or changed Node versions, run `npm run make-launcher` again.

**"The app has not been built yet"** — run `npm run build` (or `npm start`).

**Changes from Obsidian don't appear** — they're picked up within a couple of seconds while the
Local Notes tab is visible; switch back to the tab, or reload it.

---

## Development

```sh
npm run dev:server     # terminal 1: API server on :4747
npm run dev:client     # terminal 2: Vite dev server with hot reload on :5173 (proxies to :4747)
```

**Stack:** [React](https://react.dev) + [Tiptap](https://tiptap.dev) (ProseMirror) for the editor,
[markdown-it](https://github.com/markdown-it/markdown-it) for parsing, [Vite](https://vite.dev) for
the build, and a small [Express](https://expressjs.com) server for file access.

```
server/
  index.js        HTTP API, vault mounting, change feed, static files
  vault.js        everything that touches the disk: tree, pages, folders, links, images, trash
src/
  App.jsx         app shell: routing, sidebar, title, breadcrumbs, page operations
  markdown.js     Markdown ⇄ editor conversion (the on-disk format lives here)
  editor/         Tiptap editor, toolbar, slash/@ menus, image blocks, table controls
  components/     sidebar and vault picker
scripts/
  make-launcher.sh   builds the macOS Dock app
```

---

## Privacy and security

- Everything stays on your machine. There are no accounts, analytics or network calls beyond your
  own `localhost`.
- The server listens only on `127.0.0.1` / `::1` and rejects requests from other hosts or from
  other websites open in your browser.
- File access is limited to the vault you open (paths outside it are refused). The vault picker can
  browse your folders so you can choose one — keep that in mind if you ever expose the port
  beyond your own computer (don't).

---

## License

[MIT](LICENSE)
