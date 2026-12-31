import "@fontsource-variable/jetbrains-mono";
import "katex/dist/katex.min.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Assets } from "./store/assets";
import { Notes } from "./store/notes";
import { Storage } from "./store/storage";
import "./theme.css";
import "./app.css";
import "./editor/editor.css";

const root = createRoot(document.getElementById("root")!);
try {
  // Asks the browser not to clear the notes when the disk fills up.
  void navigator.storage?.persist?.();
  const storage = await Storage.open();
  const notes = await Notes.open(storage);
  root.render(
    <StrictMode>
      <App notes={notes} assets={new Assets(storage)} />
    </StrictMode>,
  );
} catch (error) {
  console.error(error);
  root.render(<p className="error">FloatNote could not open your notes: {String(error)}</p>);
}
