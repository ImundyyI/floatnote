# Vendored OneNote parser

From [`@joplin/onenote-converter`](https://www.npmjs.com/package/@joplin/onenote-converter) 3.8.2, which is based on
[onenote.rs](https://github.com/msiemens/onenote.rs). It is vendored because it is not on crates.io, and unlike
onenote.rs it reads both OneDrive downloads and desktop exports.

Licence: MPL-2.0, see [LICENSE](LICENSE). Changes to these files must stay under it. The project's documentation and
lint rules do not apply here.

Changes from the original, each marked `FloatNote` in the code:
- `Parser::parse_toc_names` reads section order without touching the disk.
- Math keeps each object's type and characters, so that `src/onenote/math.rs` can convert all of them to LaTeX.
- The `inspect` program, the Node bindings and unused dependencies are gone.
