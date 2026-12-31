# FloatNote

A notebook app for Windows, Linux, iPhone and iPad. Notebooks hold sections and subsections, as in OneNote, and pages are
written with Markdown and LaTeX. It is themed like [FloatBar](https://github.com/ImundyyI/floatbar).

## Status
Early, but usable: notebooks, sections, subsections and pages, an editor with Markdown and LaTeX, search,
drawing, OneNote import, sync between devices, and daily backups.

## Writing
- Type `/` for everything a page can contain, or use the toolbar.
- Markdown works as you type (`# `, `- `, `[ ] `, `**bold**`, `~~strike~~`, `==highlight==`) and when pasted.
- `$x^2$` makes an equation in the text and `$$x^2$$` one on its own line. Click an equation to edit it.
- Ctrl+K searches all notes, and Ctrl+N makes a new page. Right-click or drag anything in the lists to organise it.

## Drawing
Choose **Drawing** in the toolbar or the `/` menu. There is a pen, a highlighter and an eraser, and the drawing grows as
you get near its bottom. Drawings sync like text, and you can go on with them on any device.

Apple Pencil draws thicker the harder you press. Fingers scroll the page once you have used a pencil. Press the hand
button to draw with them anyway.

## Importing from OneNote
In the desktop app, choose **Import from OneNote** and one of these files:

- **From OneDrive:** right-click the notebook on onedrive.live.com and choose Download, which gives a `.zip`.
- **From OneNote for Windows:** File, Export, Notebook, OneNote Package, which gives a `.onepkg`. Sections come out
  sorted by name, because the order in these files cannot be read.

Boxes placed side by side on a OneNote page end up below one another. Attached files are left out, and the import lists
everything it had to skip.

## Sync
Sync is optional. It runs on a small server in your own Cloudflare account, and their free plan is enough. Every device
keeps a full copy of your notes, so you can write offline and the changes are merged later, also within one page.

You only set this up once:

1. Create a free account at [cloudflare.com](https://dash.cloudflare.com/sign-up). Open **Workers & Pages** there. If it
   asks for a subdomain, choose any name. Keep the page open, because it also shows your **Account ID**.
2. Open [Account API tokens](https://dash.cloudflare.com/?to=/:account/api-tokens) and create a token with the
   **Edit Cloudflare Workers** permissions, for your account only. Copy it.
3. In this repository on GitHub, open **Settings > Secrets and variables > Actions** and add two repository secrets:
   `CLOUDFLARE_API_TOKEN` with the token and `CLOUDFLARE_ACCOUNT_ID` with the account ID.
4. Under **Actions > Sync server**, press **Run workflow**. When it is done, its summary shows the server's address.
5. In FloatNote, open **Sync is off** at the bottom left, paste the address and connect. Do this right away, because the
   server belongs to the first device that connects.

For another computer, press **Show sync code** on a connected one and paste the code into Sync on the new one. For an
iPhone or iPad, see [below](#iphone-and-ipad). Treat
the code like a password. Later releases update the server by themselves.

Notes are encrypted on the way and stored in your Cloudflare account, which means Cloudflare could technically read them.
Images over 30 MB stay on the device they were added on.

If you lose every connected device, delete the `floatnote` Worker in Cloudflare and run the workflow again. This also
deletes the notes on the server.

## iPhone and iPad
FloatNote runs there as a web app on the Home Screen, from your own sync server. It costs nothing and works offline.

1. Set up [sync](#sync) on your computer.
2. On the computer, open **Sync** and press **Show sync code**. Scan the code with the camera of the iPhone or iPad, and
   open the link in Safari.
3. In Safari, press **Share**, then **Add to Home Screen**. Leave **Open as Web App** on.
4. Open FloatNote from the Home Screen. It connects by itself. If it does not, copy the sync code from the page in
   Safari and paste it under Sync in the app.

The iPhone opens on an empty quick note, which is saved in the notebook **Quick notes**. **Notebooks** shows the rest.

If the pencil skips strokes, turn off **Settings > Apple Pencil > Scribble**.

## Backups
In the desktop app, open **Backups are off** at the bottom left and choose a folder, ideally on another drive. FloatNote
then saves all your notes there every day that it is open. It keeps every backup for 30 days, and one per month after that.

Restoring adds a copy of a notebook next to your current ones, so nothing is overwritten. This also brings back notes
that were deleted on every device. Each backup is a `.zip` that holds your pages as Markdown too, so you can read them
without FloatNote. Notes in the trash are not backed up. Pictures are stored once in `images`, so keep that folder.

## Install
For iPhone and iPad, see [above](#iphone-and-ipad). For a computer, get the latest version from [Releases](https://github.com/ImundyyI/floatnote/releases):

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

The OneNote reader in `src-tauri/vendor/onenote` comes from [Joplin](https://github.com/laurent22/joplin) and is licensed
under MPL-2.0.
