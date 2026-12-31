import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { PageEditor } from "../editor/PageEditor";
import type { Page } from "../model/library";
import type { Assets } from "../store/assets";
import type { Notes } from "../store/notes";
import type { PersistedDoc } from "../store/persisted-doc";

/**
 * An open page: its title and its contents.
 * @param props - Component props.
 * @param props.page - The page. Use its id as the component's key.
 * @param props.notes - The user's notes.
 * @param props.assets - Where images are stored.
 * @param props.focusTitle - Whether to put the cursor in the title, as for a new page.
 * @returns The page.
 */
export function PageView(props: { page: Page; notes: Notes; assets: Assets; focusTitle: boolean }) {
  const { page, notes, assets } = props;
  const { id } = page;
  const [opened, setOpened] = useState<PersistedDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editor = useRef<Editor | null>(null);
  /** Set when the user left the title before the contents had loaded. */
  const wantsFocus = useRef(false);

  useEffect(() => {
    let closed = false;
    let document: PersistedDoc | null = null;
    notes.openPage(id).then(
      (loaded) => {
        // The user may already have moved on to another page.
        if (closed) return loaded.close();
        document = loaded;
        setOpened(loaded);
      },
      (reason: unknown) => setError(String(reason)),
    );
    return () => {
      closed = true;
      document?.close();
    };
  }, [notes, id]);

  return (
    <>
      <input
        className="page-title"
        aria-label="Page title"
        placeholder="Untitled page"
        autoFocus={props.focusTitle}
        value={page.title}
        onChange={(event) => notes.rename("page", id, event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "ArrowDown") return;
          event.preventDefault();
          if (editor.current) editor.current.commands.focus("start");
          else wantsFocus.current = true;
        }}
      />
      {error && <p className="error">This page could not be opened: {error}</p>}
      {opened && (
        <PageEditor
          doc={opened.doc}
          assets={assets}
          onText={(text) => notes.setPageText(id, text)}
          onReady={(ready) => {
            editor.current = ready;
            if (wantsFocus.current) ready.commands.focus("start");
            wantsFocus.current = false;
          }}
        />
      )}
    </>
  );
}
