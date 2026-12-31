# FloatNote: guide for contributors and coding agents

## What it is
A note-taking app with OneNote's structure (notebooks, sections, subsections, pages) and a Notion-like editor with
Markdown and LaTeX. It runs on Windows and Linux (Kubuntu) as a desktop app, and on iPhone as a Home Screen web app.
It should stay lightweight, cost nothing to run, and look like [FloatBar](https://github.com/ImundyyI/floatbar).

## Plan
1. **Foundation (done):** themed empty app, tests, CI, releases.
2. **Desktop app (done):** notebooks, editor, search, OneNote import.
3. **Sync:** notes are saved on the device first, then merged through the owner's free Cloudflare account.
4. **iPhone:** quick capture first, notebooks one tap away, and drawing blocks that also show on desktop.

Steps 3 and 4 are not built yet. Update this list as they land.

## Layout
| Path | Contents |
|---|---|
| `src/model/` | Data types and logic, with no React or browser code |
| `src/store/` | Saving. `notes.ts` is everything the interface can do with notes, `storage.ts` the IndexedDB database |
| `src/editor/` | The page editor, on TipTap. `extensions.ts` defines what a page can contain |
| `src/import/` | Turns what the desktop shell reads from a OneNote file into notes |
| `src/components/`, `src/App.tsx` | The interface, in React |
| `src/theme.css` | FloatBar's colours, font and radius as CSS variables |
| `src/app.css` | Layout, using those variables for theme colours |
| `src-tauri/` | The desktop shell, in Rust with Tauri 2. Keep app logic out of it so the web app has it too |
| `src-tauri/src/onenote/` | Reads OneNote files and renders each page as HTML for the editor |
| `src-tauri/vendor/onenote/` | A OneNote parser from Joplin, under MPL-2.0. Its README lists our changes |
| `scripts/next-version.mjs` | Picks the release version |
| `.github/workflows/` | `ci.yml` checks, `release.yml` builds and publishes |

## Commands
```sh
npm run lint && npm run typecheck && npm test && npm run build
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test   # needs ../dist to exist
npm run tauri dev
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
