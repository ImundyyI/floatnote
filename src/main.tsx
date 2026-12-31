import "@fontsource-variable/jetbrains-mono";
import "katex/dist/katex.min.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { App } from "./App";
import { Backups } from "./backup/backups";
import { desktopFolder } from "./backup/folder";
import { Assets } from "./store/assets";
import { Notes } from "./store/notes";
import { Storage } from "./store/storage";
import { Sync } from "./sync/sync";
import "./theme.css";
import "./app.css";
import "./editor/editor.css";

const root = createRoot(document.getElementById("root")!);
try {
  // Asks the browser not to clear the notes when the disk fills up.
  void navigator.storage?.persist?.();
  const storage = await Storage.open();
  const notes = await Notes.open(storage);
  const assets = new Assets(storage);
  // A phone has less space, so there images are only fetched when a page shows them.
  const sync = new Sync(storage, { fetchImages: isTauri(), onReceived: () => notes.indexTexts() });
  assets.fetchMissing = sync.fetchMissing;
  window.addEventListener("online", () => void sync.syncNow());
  // The user may be about to continue on another device.
  window.addEventListener("blur", () => sync.sendWaiting());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) sync.sendWaiting();
    // Phones cut the connection of an app in the background.
    else void sync.syncNow();
  });
  // The notes open without waiting for the server.
  void sync.start();
  void notes.indexTexts().catch(console.warn);
  const backups = isTauri() ? new Backups(desktopFolder, notes, assets) : null;
  void backups?.start();
  root.render(
    <StrictMode>
      <App notes={notes} assets={assets} sync={sync} backups={backups} />
    </StrictMode>,
  );
} catch (error) {
  console.error(error);
  root.render(<p className="error">FloatNote could not open your notes: {String(error)}</p>);
}
