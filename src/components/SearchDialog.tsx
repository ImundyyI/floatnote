import { useMemo, useState } from "react";
import type { Library } from "../model/library";
import { search } from "../model/search";
import { Dialog } from "./Dialog";

/**
 * Searches every page as the user types.
 * @param props - Component props.
 * @param props.library - The visible library.
 * @param props.texts - Plain text of each page.
 * @param props.onOpen - Called with the page the user chooses.
 * @param props.onClose - Called to close the dialog.
 * @returns The dialog.
 */
export function SearchDialog(props: {
  library: Library;
  texts: ReadonlyMap<string, string>;
  onOpen: (pageId: string) => void;
  onClose: () => void;
}) {
  const { library, texts } = props;
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const hits = useMemo(() => search(library, texts, query), [library, texts, query]);
  return (
    <Dialog title="Search" className="search" onClose={props.onClose}>
      <input
        type="search"
        aria-label="Search all notes"
        placeholder="Search all notes"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setIndex(0);
        }}
        onKeyDown={(event) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          const hit = hits[index];
          if (step) {
            event.preventDefault();
            setIndex(Math.max(0, Math.min(hits.length - 1, index + step)));
          } else if (event.key === "Enter" && hit) props.onOpen(hit.page.id);
          // Search boxes use the first Escape to clear themselves, and closing is more useful.
          else if (event.key === "Escape") props.onClose();
        }}
      />
      <div className="hits">
        {hits.map(({ page, location, snippet }, i) => (
          <button key={page.id} className={i === index ? "hit selected" : "hit"} onClick={() => props.onOpen(page.id)}>
            <strong>{page.title || "Untitled page"}</strong>
            <span className="muted">{location}</span>
            {snippet && (
              <span>
                {snippet.before}
                <mark>{snippet.match}</mark>
                {snippet.after}
              </span>
            )}
          </button>
        ))}
        {query.trim() && hits.length === 0 && <p className="muted">No pages match.</p>}
      </div>
    </Dialog>
  );
}
