import { useState } from "react";
import { Sidebar } from "./components/Sidebar";
import type { Library } from "./model/library";

/**
 * The app shell: the notebook panel beside the page, or behind a button on narrow screens.
 * @param props - Component props.
 * @param props.library - The library to show.
 * @returns The whole app.
 */
export function App({ library }: { library: Library }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shell">
      <Sidebar library={library} open={open} />
      <main className="panel page">
        {/* Hidden by app.css on wide screens, where the panel is always visible. */}
        <button className="menu-button" aria-expanded={open} aria-controls="notebooks" onClick={() => setOpen(!open)}>
          {open ? "Close" : "Notebooks"}
        </button>
        <div className="empty">
          <h1>FloatNote</h1>
          <p className="muted">Your pages will open here.</p>
        </div>
      </main>
    </div>
  );
}
