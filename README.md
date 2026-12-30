# FloatNote

A notebook app for Windows, Linux and iPhone. Notebooks hold sections and subsections, as in OneNote, and pages are
written with Markdown and LaTeX. It is themed like [FloatBar](https://github.com/ImundyyI/floatbar).

## Status
Early. This version is the themed, empty app. Next come the editor and notebooks with OneNote import, then sync, then
the iPhone web app with drawing.

## Install
Get the latest version from [Releases](https://github.com/ImundyyI/floatnote/releases):

- **Windows:** the `.exe` installer. It is unsigned, so SmartScreen may warn you.
- **Kubuntu and other Debian-based systems:** the `.deb`.
- **Other Linux:** the `.AppImage`.

## Develop
You need Node 22.12 or later, Rust, and [Tauri's system libraries](https://v2.tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev   # the desktop app
npm run dev         # the same app in a browser
npm test
```

[AGENTS.md](AGENTS.md) explains how the project is put together and how to contribute.
