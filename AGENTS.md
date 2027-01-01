# FloatNote: guide for contributors and coding agents

## What it is
A note-taking app with OneNote's structure (notebooks, sections, subsections, pages) and a Notion-like editor with
Markdown and LaTeX. It runs on Windows and Linux (Kubuntu) as a desktop app, and on iPhone and iPad as a
Home Screen web app.
It should stay lightweight, cost nothing to run, and look like [FloatBar](https://github.com/ImundyyI/floatbar).

## Plan
1. **Foundation (done):** themed empty app, tests, CI, releases.
2. **Desktop app (done):** notebooks, editor, search, OneNote import.
3. **Sync (done):** notes are saved on the device first, then merged through the owner's free Cloudflare account.
4. **iPhone and iPad (done):** quick capture first, notebooks one tap away, and drawing blocks for Apple Pencil that
   also work on desktop.

## Layout
| Path | Contents |
|---|---|
| `src/model/` | Data types and logic, with no React or browser code |
| `src/store/` | Saving. `notes.ts` is everything the interface can do with notes, `storage.ts` the IndexedDB database |
| `src/editor/` | The page editor, on TipTap. `extensions.ts` defines what a page can contain |
| `src/sync/` | The app's side of sync. `protocol.ts` is shared with the server |
| `src/drawing/` | Drawing blocks. `strokes.ts` is the format, `pointer.ts` decides what draws and what scrolls |
| `src/web/` | What only the web version does: installing, connecting by a scanned code, working offline |
| `src/backup/` | Daily backups. `archive.ts` is the file format, `backups.ts` the schedule and restoring |
| `server/` | The sync server, a Cloudflare Worker, with tests that sync several devices through it |
| `src/import/` | Turns what the desktop shell reads from a OneNote file into notes |
| `src/components/`, `src/App.tsx` | The interface, in React |
| `src/theme.css` | FloatBar's colours, font and radius as CSS variables |
| `src/app.css` | Layout, using those variables for theme colours |
| `src-tauri/` | The desktop shell, in Rust with Tauri 2. Keep app logic out of it so the web app has it too |
| `src-tauri/src/onenote/` | Reads OneNote files and renders each page as HTML for the editor |
| `src-tauri/src/backup.rs` | Reads and writes the backup folder. The frontend can only name files in it, never paths |
| `src-tauri/vendor/onenote/` | A OneNote parser from Joplin, under MPL-2.0. Its README lists our changes |
| `src-tauri/icons/logo.png` | The original logo, 50 by 50 pixel art. The other icons, `public/icon.png` and `public/apple-touch-icon.png` are made from it. Scale it without smoothing |
| `scripts/service-worker.js` | Keeps the web version working offline. `vite.config.ts` adds the list of files |
| `scripts/next-version.mjs` | Picks the release version |
| `.github/workflows/` | `ci.yml` checks, `release.yml` builds and publishes, `server.yml` deploys the sync server |

## Commands
```sh
npm run lint && npm run typecheck && npm test && npm run build
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test   # needs ../dist to exist
npm run tauri dev
npm run server   # the sync server on this machine, at http://localhost:8787
```

## How notes are stored
- Everything the user writes is a [Yjs](https://github.com/yjs/yjs) document, which can merge edits made on two devices.
  One document, `library`, holds the notebooks, sections and pages. Each page's contents are a document of their own,
  `page:<id>`, so that opening the app does not load every page.
- Every change is saved to IndexedDB as it happens. There is no save button.
- Images are stored once, under the hash of their contents, and pages refer to them as `asset:<hash>`.
- Deleting sets `deletedAt`, which is the trash. Only emptying the trash removes anything.
- Changing the names of documents, record fields or editor nodes makes existing notes unreadable. Add new ones instead,
  with a default for notes that do not have them.

## How sync works
- The server keeps a log. Each entry is a Yjs update of one document, and an empty entry means the document was deleted
  for good. A device sends its new changes with the last log position it has, and gets back everything after it.
- Edits go into `updates` and `outbox` in one transaction, and leave `outbox` once the server has them. Repeating an
  exchange is harmless, so any failure is handled by trying again.
- The server merges a document's entries when there are 64, at the position of the last one.
- A WebSocket only says that something changed. It sleeps while idle, so open apps cost nothing.
- Images travel separately. An `asset:<hash>` entry announces each one. Desktops fetch them all, phones when shown.
- The first device's key becomes the server's only key. The server stores its hash. A sync code is `<address>/#<key>`.
- The free plan allows 100,000 requests and 100,000 written rows a day. Keep that in mind when changing how often the app
  sends. Never add anything that needs a paid plan.
- The apps' security policy only allows `https:`, so the desktop app cannot use a server on this machine. Use the browser
  with `npm run dev`.
- When messages change shape, or a page can contain a new kind of block, raise `VERSION` in `protocol.ts`. The editor
  removes blocks it does not know, so an older app has to stop syncing until it is updated. Server tables may already hold notes, so only extend them.

## How drawings work
- A drawing block only holds an id. Its strokes are a Yjs array named `drawing:<id>` in the same page document, one entry
  per stroke, so that strokes from two devices merge. Strokes are never changed, only added and removed.
- Deleting the block leaves the strokes in the document, because undo needs them.
- A pencil or mouse always draws. A finger draws until the device sees a pencil, and scrolls from then on.
- Safari takes a pencil for scrolling unless `touchmove` is prevented, which `pointer.ts` does.
- Scribble on iPad types what is drawn into any editable text under the pencil, and the page is always behind a
  drawing. `typing.ts` therefore makes the page read-only while a drawing is being worked on. Only a real iPad has Scribble.

## How the web version works
- The sync server hands it out from `dist`, at the same address. Its release is part of deploying the server.
- The code under Sync is that address with the key behind `#`. On an iPhone, the Home Screen app cannot see what Safari
  stored except cookies, so `link.ts` passes the key on in one.
- A new version downloads in the background and starts at the next launch, or when the user presses **Restart to update**.

## How backups work
- A backup is a zip with every page as Markdown, and in `restore/` the same pages as Yjs documents plus `index.json`.
  Pictures are shared by all backups, in `images/` beside them, and are never deleted.
- Restoring creates new records with new ids. Putting old ones back would do nothing, because in Yjs a deletion wins.
- Backups must stay restorable for years. Raise `version` in `index.json` when its shape changes, and keep reading old ones.

## Design rules
- Records are flat and refer to their parent by id. Sync will merge offline edits, so any reader must cope with a
  missing parent or a loop without hiding notes. `buildSectionTree` is the example to follow.
- The layout has one breakpoint, 700px. Below it, the notebook panel opens over the page.
- Desktop Linux runs in WebKitGTK and iPhone in Safari, so check that a web feature works in WebKit before using it.

## Code rules
- Every function has a documentation header, the equivalent of Doxygen: TSDoc/JSDoc in TypeScript and scripts, `///` in
  Rust. ESLint and Clippy enforce this.
- Inside functions, comment the important or non-obvious lines briefly, saying why rather than what.
- New behaviour comes with unit tests, next to the code as `*.test.ts(x)`. Never skip a test to get CI green.

## Branches and releases
- `main` is protected and changes only through pull requests with passing checks. `dev` is the working branch.
- Features: branch from `dev`, open a pull request into `dev`, then merge `dev` into `main` to release.
- Urgent fixes: branch `fixes/<name>` from `main` and open a pull request into `main`. Then merge `main` back into `dev`.
- Merge into `main` with a merge commit. Squashing `dev` would make its next pull request conflict.

Every merge into `main` publishes a release with Windows and Linux downloads:

| Merged from | Version |
|---|---|
| `fixes/*` | Z goes up: 1.2.3 to 1.2.4 |
| anything else | Y goes up: 1.2.3 to 1.3.0 |

If several merges land before a release runs, they share one release, and one non-fix makes it a Y release. X is raised
by hand: publish a `vX.0.0` release from `main`. Tags hold the version, and `0.0.0` in `package.json` is a placeholder
that the release workflow fills in at build time.
