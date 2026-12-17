# Local Notes

A Notion-style note-taking app that runs **entirely on your own computer**, in your browser.
Your notes are plain Markdown files in a folder you choose — an
[Obsidian](https://obsidian.md)-compatible vault — so they stay readable and portable forever.

- ✍️ **Notion-like editing** — a formatting toolbar (hide it with the **T≡** button or ⌥⌘F) and Markdown shortcuts
- 🔎 **Search** — across page names, folder names, front matter and text (⌘P)
- 🎨 **Your colors** — light/dark/auto, an accent color, and cool-to-warm background tones
- 📁 **Pages and folders** — a sidebar that mirrors your vault on disk; nested sub-pages
- 🔗 **Page links** — type `@` or `[[` to link pages; renames update links everywhere
- 🖼️ **Images done right** — paste or drop, place side by side, resize and crop in place (non-destructive)
- 🎬 **Media and files** — video and audio play inline; PDFs and other files attach as clickable chips, and PDFs can be previewed right in the page
- 📊 **Tables** — add, delete and drag rows/columns; resize columns
- 💻 **Built-in terminal** (desktop app) — a shell in your vault that knows which page you opened it from; **Claude Code** starts it with that context, on Haiku (quick edits) or your usual model; the **✕** ends the terminal and everything running in it
- 🔄 **Works alongside Obsidian** — edits made in either app show up in the other
- 🔒 **Private by design** — no accounts, no cloud, no telemetry; the server only listens on `localhost`

> **Status:** a personal project, developed and tested on macOS with Chrome/Brave. It should also
> run on Windows and Linux (see [Platform notes](#platform-notes)).

---

## Contents

- [Quick start](#quick-start)
- [Desktop app (macOS)](#desktop-app-macos)
- [Dock launcher for the browser version (macOS)](#dock-launcher-for-the-browser-version-macos)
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
works as-is) or create a new one. To **switch vaults**, click the vault name at the top of the
sidebar: pick one of your recent vaults (hover one and click × to drop it from the list), or
*Open or create a vault…* for another folder. You can also open one directly:

```sh
npm start -- ~/Documents/My\ Notes
```

---

## Desktop app (macOS)

Local Notes also runs as a standalone Mac app (built with [Electron](https://www.electronjs.org)):
its own window and Dock icon, a native menu bar, and native window tabs. It's the same app and
the same vault format — use either version, or both.

**Build and install it** (Apple Silicon; about 2 minutes the first time):

```sh
npm install
npm run app:dist       # → release/Local Notes-<version>-arm64.dmg (and a .zip)
```

Open the `.dmg` and drag **Local Notes** to Applications. Because the app isn't signed with a paid
Apple Developer ID, the first time macOS may say it "can't be opened" or is from an
"unidentified developer": **right-click the app → Open → Open** (or System Settings → Privacy &
Security → *Open Anyway*). After that it opens normally. Building it yourself on your own Mac
usually skips this prompt.

To try it without packaging: `npm run app`.

**In the desktop app:**

| Menu | Shortcut |
|---|---|
| File → New Page (in the current folder) | ⌘N |
| File → New Folder | ⌥⌘N |
| File → New Tab (native macOS tab) | ⌘T |
| File → New Window | ⇧⌘N |
| File → Search… | ⌘P |
| File → Open File… (a Markdown file, in a new window) | ⇧⌘O |
| File → Open Vault… (native folder picker; this window only) | ⌘O |
| File → Pin Page to Another Vault… | |
| File → Show Vault in Finder | |
| View → Back / Forward | ⌘[ / ⌘] |
| View → Toggle Sidebar | ⌘\\ |
| View → Hide / Show Page List | ⌥⌘\\ |
| View → Toggle Dark Mode | ⇧⌘D |
| Window → Merge All Windows, Show Tab Bar, … | (macOS) |

⌘-click a page opens it in a new **tab**, ⇧-click in a new **window**; web links open in your
default browser.

**Each window has its own vault.** Open Vault… switches only the window you're in; new tabs and
windows start on the same vault as the window they came from (a brand-new window starts on the vault
you used last).

**Opening Markdown files** (make Local Notes the default app for `.md`, or use File → Open File…,
"Open With", or drop a file on the Dock icon): a file inside one of your vaults opens on that page,
in a new window on that vault. Any other file (a README in a code project, something in Downloads)
opens **on its own** in a new window: just that file, no sidebar, marked *Not in a vault*. Its folder
isn't treated as a vault, so nothing else there is listed, moved or tracked, and the file is saved
exactly as you write it (no id or dates are added to it). Opening a file that's already open brings
its window to the front. Right-click a misspelled (underlined) word for spelling suggestions and
*Add to Dictionary*, along with Cut / Copy / Paste. The app remembers its window size and position, runs its own private server
while it's open (on a random port), and stops it when you quit — it doesn't touch the browser
version's port 4747.

---

## Dock launcher for the browser version (macOS)

Prefer to use Local Notes in a browser tab? Build a clickable **Local Notes** icon for your Dock
that starts the server and opens (or switches to) the browser tab:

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
| Options for a page or folder | **Right-click** it (open in new tab/window, pin, add sub-page, rename, delete…) |
| Create inside a folder | Hover the folder → **+** (new page), or right-click → New page / New folder |
| Rename a folder | Right-click → Rename |
| Rename a page | Edit the big title at the top of the page (the title *is* the file name) |
| Add a sub-page | Right-click → Add sub-page, or type **`@`** in a page → *New sub-page* |
| Delete | Click a page or folder in the sidebar to select it, then press **⌫** (or right-click → Delete). It moves to the vault's `.trash`; **Undo** in the notice, or **⌘Z**, puts it back |
| Delete a folder but keep what's in it | Deleting a folder that isn't empty asks first: **Delete folder and contents**, or **Delete folder, keep contents**, which moves everything in it up one level. A name that's already taken there gets a number ("Plan 1.md"), and links, pins and pictures follow the moved pages. Undo puts it all back. An empty folder is deleted without asking |
| Export a page as PDF or HTML | The **export** button (↑ box) at the top right → **PDF** or **HTML**, then choose where to save. You get a clean copy of the page as it looks, in the light theme, with images embedded, toggles opened, and no comments or editing controls. Links to other pages become plain text, and videos show just their file name. A secret note exports only while it's open, after a warning, because the exported file isn't encrypted |
| Copy a page's markdown | Copy group, first button (copy icon): copies the page — title included — as plain markdown (no hidden front matter or app-only comments) |
| Copy a page's file path | Copy group, second button (ⓘ — hover it to see the path): copies the full path of the `.md` file on disk |
| Find text in the open page | **⌘F** (Ctrl+F). Every match is highlighted; **Enter** / **⇧Enter** (or ⌘G / ⇧⌘G) step through them, **Esc** closes and leaves the match selected. To search every page, use **⌘P** |
| Move the selection | **↑ / ↓** while a sidebar row is selected |
| Pin a page to the top | Right-click → Pin to top. Drag pinned pages to reorder them; hover one to unpin |
| Pin a note into another vault | Right-click → **Pin to another vault…** (or File → Pin Page to Another Vault…, which also works for a loose file) and choose the vault. The note stays where it is; that vault lists it under Pinned with a small **↗ vault name** tag, and opening it there edits the original file (the top bar shows where it lives). It can't be renamed, moved or deleted from there; right-click it → *Open in "vault"* to do that in its own vault |
| Add one page to the bottom of another | **Drag** the page in the sidebar onto another page (it lights up with *Add to bottom*). Its text lands at the bottom under its title and an *Added …* date and time, and the dragged page moves to the trash. **Undo** in the notice takes it back out. Hovering a closed folder while dragging opens it. Secret notes and folder pages can't be dragged |

Adding a sub-page to a page turns it into a folder holding the page and its sub-pages
(see [How your notes are stored](#how-your-notes-are-stored)).

### Focused writing

Hide the sidebar with the button at the top-left of the window or **⌘\\** (Ctrl+\\ on
Windows/Linux; in the desktop app also View → Toggle Sidebar). The page re-centres; the same
button or shortcut brings the sidebar back, and the app remembers your choice.

### Screen sharing: hide your note list

Click the **Pinned** or **Pages** heading in the sidebar to hide that list (click again to show
it), or press **⌥⌘\\** (desktop app: View → Hide / Show Page List) to hide or show both at once.
The sidebar stays open, nobody sees your other notes' titles, and the note you're on stays
visible. The app remembers which lists are hidden.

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

- **Toolbar** (under the top bar), kept short: undo/redo, text style (normal, heading 1–3), inline
  code, quote, code block, **upload media**, table, comment and the copy buttons. Bold, italic,
  strikethrough, links, lists, checklists, dividers and toggles are keyboard shortcuts, Markdown
  typing or the right-click menu (below). Hover any button to see its shortcut.
- **Note mode** (desktop app): shrink the window below about 600×400 and it turns into a sticky
  note showing just the page (title and text, still fully editable). The pin in its corner keeps it
  on top of other windows. Make the window bigger again to get the full layout back (this also
  unpins it). New windows still open at your last normal size.
- **Page order:** the sidebar lists pages by **last edited** (newest first) by default. Use the sort
  button next to *Pages* to switch to **date created** or **name (A–Z)**; your choice is remembered.
  Folders stay above pages, and a folder's own page stays at the top of the folder.
- **Sidebar width:** drag the sidebar's right edge to resize it. Hiding and showing the sidebar
  (⌘\\) puts it back to the default width (so does double-clicking the edge).
- **Toggles** (collapsible sections): highlight some text, right-click → **Add to Collapsible
  Section**, and exactly what you highlighted folds into a closed section that shows the start of
  its first line, faded, with how many more lines are hidden. If the highlight starts or ends
  partway through a line, the line is split there: the text before stays above the section and the
  rest carries on below it (a list splits the same way, keeping its bullets). Click the arrow or that preview to open it. ⌘⌥T also makes
  one (open, ready for a title); with just a cursor, the current line becomes the toggle's title. In the title, ↩ moves into the content; ↩ on an empty last line
  steps back out; ⌫ at the start of the title turns it back into plain lines. On disk a toggle is an
  Obsidian foldable callout (`> [!toggle]- Title`, `+` when open), so it folds there too.
- **Markdown shortcuts** at the start of a line: `# ` `## ` `### ` headings, `- ` bullets,
  `1. ` numbers, `[] ` to-do, `> ` quote, ```` ``` ```` code block, `---` divider. Inline:
  `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``.
- **Keyboard:** ⌘B bold · ⌘I italic · ⌘⇧X (or ⌘⇧S) strikethrough · ⌘E inline code · ⌘K link ·
  ⌘⌥1/2/3 headings · ⌘⌥0 normal text · ⌘⇧8 bullets · ⌘⇧7 numbers · ⌘⇧9 checklist ·
  ⌘⇧B quote · ⌘⌥C code block · ⌘⌥T toggle · ⌘Z / ⌘⇧Z undo/redo · ⌘S save now
  (use Ctrl instead of ⌘ on Windows/Linux).

Everything saves automatically about half a second after you stop typing.

### Secret notes (desktop app)

Keep passwords, API keys and recovery codes in a note whose text is encrypted.

- **New:** **New secret note** at the bottom of the sidebar (or File → New Secret Note, ⇧⌘L).
  Turn an existing page into one, or back, by right-clicking it in the sidebar.
- **Opening one asks for Touch ID** (or your Mac password), then it stays unlocked for 5 minutes.
  It locks again after 5 minutes without typing or clicking, or with the 🔒 button in the top bar.
  Unlocked, it's a normal page: write anything.
- In the sidebar a secret note has a small 🔒 after its name.
- **Show / hide:** View → Show / Hide Secret Notes (⇧⌘K) hides them from the sidebar, pins, search
  and page-link suggestions. They stay where they are, just out of sight.
- **How it's stored:** the title (file name) stays readable; the text is encrypted, so page
  history, sync, Obsidian and Claude Code only see `🔒 Secret note (encrypted by Local Notes)`
  and ciphertext. The key lives in your Mac's Keychain, so secret notes open **only on this Mac**.
- **Making a page secret** deletes its comments and removes its readable versions from page
  history (backups made outside the app still have them). Search only matches its title.
- Secret notes have no comments, no Edit with AI, and files can't be added to them (attachments
  aren't encrypted).

### Edit with AI (desktop app)

Highlight some text, right-click → **Edit with AI…**, type what should change ("fix typos", "make
this a checklist") and press Enter. The change is made to that text straight
away; ⌘Z (or page history) undoes it. For bigger changes or a conversation, use Claude Code in the
terminal.

- **Only the highlighted text can change.** Only that text is sent; the answer only ever replaces that
  range; and if you edit the highlighted text while the AI is working, nothing is changed.
- Images, files and page links are sent as placeholders (the AI never sees a file path) and must
  come back untouched, or nothing is changed.
- Uses Claude Code (Haiku) with your existing login, run with no tools, no MCP servers and no
  CLAUDE.md, in an empty folder, so it can only reply with text.

### Comments

Comments sit beside the page, next to the text they're about (like Notion), and never go into the
Markdown. They're stored in `.local-notes/comments/<page id>.json` inside the vault, so they travel
with it and stay with a page when it's renamed or moved.

- **Add one:** highlight text, then **Comment** in the toolbar, right-click → **Comment**, or ⇧⌘M. Click highlighted text to open
  its comment and **reply**. Each comment can be **resolved** (✓) or deleted.
- **Show / hide:** the speech-bubble button in the top bar.
- **The ⋯ menu** above the comments shows resolved ones, resolves them all, or deletes them all.
- **Claude Code:** in the terminal, ask it to review or comment on the page. It uses the
  `notes-comment` command, which only adds comments and never edits the page itself. It can read
  existing comments and replies (`notes-comment list`) and reply to or resolve them. Your replies
  don't start Claude; it only sees them when you ask it to look again.
- Comments follow their text as you edit. If the text is removed, the comment moves to "Text no
  longer on the page" with its original quote.

### Email inbox (desktop app, Fastmail)

Email an idea from your phone and it lands in a page here: every email sent to a Fastmail address you
choose is added to one page (default **Running Inbox**), newest at the bottom (or top).

- **Set up:** View → **Email Inbox…**. Paste a Fastmail API token (Fastmail → Settings → Privacy &
  Security → API tokens, with **Mail** access), enter the address to collect from and the address(es)
  you send from, pick the vault and page, then **Turn on**. The token is kept in your Mac's Keychain.
- **Capture:** send an email to that address from Mail, the Fastmail app, the Share sheet, or Siri
  ("email Local Notes …"). The subject and time become a heading; quoted replies, signatures and
  "Sent from my iPhone" are dropped.
- **Nothing is lost while your Mac is off:** Fastmail keeps the emails; the app collects them when it
  opens, and instantly while it's running. Each one is then moved to an **Imported to Local Notes**
  folder (or just marked read), so nothing is added twice.
- **Only your mail:** emails from other senders, or that Fastmail can't confirm came from you, are
  skipped and listed under *Recently skipped*.
- **When something goes wrong** it says so plainly: offline or Fastmail busy → it retries on its own;
  token expired or revoked → **Email inbox needs attention** appears in the sidebar (and a
  notification), and the emails wait in Fastmail until you paste a new token; vault folder missing →
  emails wait until it's back.
- Rename or move the page and new notes follow it; delete it and it's made again. If you're typing in
  the page when an email arrives, it's added without interrupting you.
- **Attachments:** pictures are saved to the vault's `attachments/` folder and shown in the entry
  (iPhone HEIC photos are converted to JPEG). Text files (.txt, .md, .csv, .json…) are copied into
  the entry. Anything else (PDFs, documents…) is only named, and stays in the email in Fastmail.
- Fastmail's search can be slow to pick up new mail (especially mail with attachments), so each
  check also looks through the last couple of weeks of mail directly.

### Page history

The app keeps a history of your pages, so you can see or bring back earlier versions.

- **Open it** with the 🕘 button at the top right (or **View → Page History…**, ⌘⇧H).
- Pick a version on the left to see the page **as it was**, or switch to **Changes since** to see
  what was added and removed since then. **Restore this version** puts it back in the page (⌘Z
  undoes the restore; what you had is kept in the history too).
- **Snapshots** are taken when a vault opens, about 30 seconds after you stop editing (at most
  every 3 minutes while you keep going), and when you quit. Edits made outside the app (Obsidian,
  Claude Code in the terminal…) are picked up too.
- A page keeps its history when you rename or move it.
- **Where it's kept:** a git repository in `~/.local-notes/history/`, *outside* your vault — the
  vault folder is left exactly as it is, and a vault that's already a git repo isn't affected.
  Only pages (`.md` files) are tracked, not attachments, so it stays small.

### Backups

Page history is for undoing your own changes, not a backup: it lives on the same Mac as your notes.
Local Notes doesn't make backups itself, because a vault is just a folder of Markdown files and
your usual backup tool already handles it better (copies kept off the Mac, schedules, encryption).

- **Time Machine**, or any backup of your whole home folder, covers both your notes and their page
  history. Nothing else to do.
- **Tools that copy only the vault folder** (iCloud Drive, Dropbox, a git remote of the vault…)
  save your notes but **not** their history, which lives in `~/.local-notes/history/`. If the Mac is
  lost, the notes are safe and only the earlier versions are gone. To keep those too, also back up
  `~/.local-notes/`.
- Don't move or sync the history folder *into* a synced folder like iCloud Drive or Dropbox. Sync
  services handle git's many small files badly and can corrupt the repository.
- Deleted pages sit in the vault's `.trash` folder, and removed images in `.trash/attachments` for
  7 days, so a backup of the vault folder includes them.

To **select text**, you can start dragging from the empty space beside, above or below it — the
selection snaps to the nearest line.

### Search

Press **⌘P** (Ctrl+P on Windows/Linux), or click **Search** at the top of the sidebar. It matches
page names, folder names, front matter (properties like `tags:` or `author:`) and page text —
every word you type must appear somewhere in the page, accents don't matter, and matches are
highlighted. **↑/↓** to move, **Enter** to open, **⌘Enter** for a new tab, **⇧Enter** for a new
window.

### Appearance

The button at the top-right of the window opens a small **Appearance** panel. Pick one of the
ready-made **themes** — Default (follows your system's light/dark setting), Paper, Sage, Lavender,
Ocean, Graphite, Midnight, Forest, Espresso and Plum — or open **Customize** to set your own:

- **Mode** — Auto (follows your system), Light or Dark
- **Color** — the theme's color: it tints the page, sidebar and panels, and sets the accent used
  for links, selections, highlights and buttons
- **Intensity** — how strongly the backgrounds take on that color (0 = neutral)
- **Warmth** — shifts everything from cool blue-grey, through neutral, to warm paper
  (double-click the slider to return to neutral)
- **Reset colors** — back to the original look

Changes apply as you drag. Your look is remembered automatically (in the app's settings,
`~/.local-notes/config.json`), so it's there the next time you open the app — and the desktop and
browser versions share it. (In the desktop app, View → Toggle Dark Mode, ⇧⌘D,
cycles the mode.)

### Links between pages

Type **`@`** or **`[[`** and pick a page (or create a new sub-page). Links appear as page chips; click
one to open that page. Renaming or moving a page updates links to it across the whole vault.

### Media and files

The toolbar's **Upload** button (📎), pasting, or dragging files in all work for any file:

- **Images** become image blocks (see below).
- **Video and audio** (mp4, mov, webm, mp3, wav, m4a, …) play inline, with a *Remove* button.
- **Other files** (PDFs, documents, spreadsheets, zips, …) appear as a 📎 chip; click it to open the
  file (a browser tab, or its default app in the desktop app).
- **PDF preview:** a PDF's chip has an 👁 button that shows the PDF right in the page, in a mini
  viewer you can scroll, zoom and resize (drag its bottom-right corner). Click it again to hide it.
  A previewed PDF is saved as `![[file.pdf]]` (Obsidian shows that inline too), a plain one as
  `[[file.pdf]]`.

Files are saved in the vault's `attachments/` folder.

### Images

- **Add:** paste (⌘V), drag files in, or use the toolbar's **Upload** button.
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

Insert with the toolbar. **Tab** moves between cells. Hover a table for controls:

- **+** bars on the right and bottom add a column or row; the **trash icons** beside them delete
  the row/column containing the cursor (or the last one) — hovering one highlights what it will
  delete. The table icon at the top-right deletes the whole table.
- **Drag** the grip above a column or beside a row to move it; **click** the grip for insert and
  delete options. With a row or column selected, **Delete** removes it.
- **Drag a column border** to resize it.

Tables are saved as standard Markdown pipe tables, so the first row is always the header, and
cells hold text (line breaks inside a cell are stored as `<br>`).

### Terminal and Claude Code (desktop app)

The desktop app has a terminal built in, for working on your vault from the command line — for
example with [Claude Code](https://claude.com/claude-code).

- **Open / hide:** the terminal button at the top right, **View → Toggle Terminal**, or **⌃`**.
  Drag the panel's top edge to resize it; hiding and showing it (or double-clicking the edge) puts it
  back to the default height.
- It runs your normal shell (zsh, with your usual PATH and settings), **starting in the vault folder**.
- **It carries the page you opened it from**, shown as a chip in the panel header and available as:

  | Variable | Example |
  | --- | --- |
  | `$LOCAL_NOTES_FILE` | `/Users/you/Notes/Projects/Plan.md` |
  | `$LOCAL_NOTES_PAGE` | `Projects/Plan.md` (relative to the vault) |
  | `$LOCAL_NOTES_VAULT` | `/Users/you/Notes` |

- **Claude Code** button: runs `claude` in the terminal and tells it which page you're on (and how
  the vault is laid out), so "tidy up this page" means that page. Requires Claude Code to be
  installed. Its edits appear in the app as they happen.
- **Shortcuts** work like macOS Terminal: **⌘K** clear, **⌘C / ⌘V** copy / paste, **⌘A** select all,
  **⌘← / ⌘→** start / end of line, **⌥← / ⌥→** move by word, **⌘⌫** / **⌥⌫** delete to line start / delete word,
  **⌘↑ / ⌘↓** scroll to top / bottom, and **⇧↩** for a new line without running (handy in Claude Code).
  **⌃C** interrupts as usual.
- The page context is fixed for the session. Moving to other pages while the terminal is open
  doesn't change it, and hiding and showing it again on the same page keeps the session (and
  anything running in it). **Opening the terminal from a different page starts a fresh session for
  that page** — the previous session is closed.
- The shell closes when you close the window or quit the app.
- Its colors follow your theme, on a slightly shaded panel so it stands apart from the page.
- Not available in the browser version — a web page that can run commands would be a security risk.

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
- **Video/audio** are Obsidian embeds (`![[attachments/clip.mp4]]`) and **other files** are links
  (`[[attachments/report.pdf]]`), so they play/open in Obsidian too.
  Several images in one paragraph form a side-by-side row (Obsidian shows them side by side too).
- **Crops and table column widths** are stored in HTML comments (`<!--ln:…-->`) that Obsidian
  ignores, so Obsidian shows the uncropped image and default column widths.
- **Sub-pages:** adding the first sub-page to `Ideas.md` turns it into `Ideas/Ideas.md` (with image
  paths adjusted). Older layouts with `Ideas.md` *beside* an `Ideas/` folder are moved inside
  automatically when a vault opens.
- **Pinned pages** are listed in `.local-notes/pins.json` inside the vault (hidden from Obsidian), so
  they travel with the vault; they follow pages that are renamed or moved. A note pinned from
  another vault is listed by its full path.
- **Removed attachments:** when you remove an image or file from a page and no other page uses it, it moves to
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
| `npm run make-launcher` | Create/refresh the macOS Dock launcher (browser version) |
| `npm run app` | Run the desktop app from source |
| `npm run app:dist` | Build the desktop app → `release/*.dmg` and `release/*.zip` |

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
  app.js          HTTP API, vault mounting, change feed, static files (startServer())
  index.js        command-line entry point
  vault.js        everything that touches the disk: tree, pages, folders, links, images, trash
electron/
  main.js         desktop app: windows, native tabs, menu bar, starts the server
  preload.cjs     the small bridge the web app uses for menu commands, the folder picker and the terminal
  terminal.js     embedded terminal (node-pty), one shell per window
src/
  App.jsx         app shell: routing, sidebar, title, breadcrumbs, page operations
  markdown.js     Markdown ⇄ editor conversion (the on-disk format lives here)
  editor/         Tiptap editor, toolbar, @ menu, image/media blocks, table controls
  components/     sidebar, search, vault picker, appearance, terminal panel
scripts/
  make-launcher.sh   builds the macOS Dock launcher for the browser version
  make-icon.sh       renders the app icon (build/icon.icns)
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
- The desktop app's terminal runs in the app itself and talks to the window directly; it is never
  reachable over the network, and the browser version has no terminal at all.

---

## License

[MIT](LICENSE)
