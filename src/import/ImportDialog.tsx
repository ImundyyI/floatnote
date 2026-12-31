import { useState } from "react";
import { Dialog } from "../components/Dialog";
import type { Assets } from "../store/assets";
import type { Notes } from "../store/notes";
import { importNotebook, readOneNoteFile, type ImportResult } from "./onenote";

/** Where an import stands. */
type Status =
  | { step: "choose"; error?: string }
  | { step: "working"; text: string }
  | { step: "done"; result: ImportResult };

/**
 * Imports a OneNote file, with instructions for getting one.
 * @param props - Component props.
 * @param props.notes - Where to add the notebook.
 * @param props.assets - Where to store its pictures.
 * @param props.onOpen - Called with the new notebook when the user wants to see it.
 * @param props.onClose - Called to close the dialog.
 * @returns The dialog.
 */
export function ImportDialog(props: {
  notes: Notes;
  assets: Assets;
  onOpen: (notebookId: string) => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<Status>({ step: "choose" });

  /**
   * Imports the chosen file.
   * @param file - The file.
   */
  const start = async (file: File) => {
    try {
      setStatus({ step: "working", text: `Reading ${file.name}…` });
      const notebook = await readOneNoteFile(file);
      const result = await importNotebook(props.notes, props.assets, notebook, (done, total) =>
        setStatus({ step: "working", text: `Adding page ${done} of ${total}…` }),
      );
      setStatus({ step: "done", result });
    } catch (error) {
      setStatus({ step: "choose", error: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    // Closing halfway would hide the result, so it is not possible while working.
    <Dialog title="Import from OneNote" onClose={status.step === "working" ? undefined : props.onClose}>
      {status.step === "choose" && (
        <>
          {status.error && <p className="error">{status.error}</p>}
          <p>First get your notebook out of OneNote, in one of these ways:</p>
          <ul>
            <li>
              <strong>OneDrive:</strong> open onedrive.live.com, right-click the notebook and choose Download. You get a
              .zip file.
            </li>
            <li>
              <strong>OneNote for Windows:</strong> choose File, Export, Notebook, OneNote Package. You get a .onepkg
              file.
            </li>
          </ul>
          <p className="muted">
            Text, formatting, lists, tables, pictures, equations and handwriting are kept. Attached files are not
            supported yet, and you will see a list of anything left out. Your OneNote notebook is not changed.
          </p>
          <label className="button primary">
            Choose file
            <input
              type="file"
              accept=".one,.onepkg,.zip"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void start(file);
              }}
            />
          </label>
        </>
      )}
      {status.step === "working" && <p role="status">{status.text}</p>}
      {status.step === "done" && (
        <>
          <p>
            Imported <strong>{status.result.title}</strong> with {status.result.pageCount}{" "}
            {status.result.pageCount === 1 ? "page" : "pages"}.
          </p>
          {status.result.problems.length > 0 && (
            <>
              <p>These things were left out:</p>
              <ul className="problems">
                {status.result.problems.map((problem, i) => (
                  <li key={i}>{problem}</li>
                ))}
              </ul>
            </>
          )}
          <button className="primary" onClick={() => props.onOpen(status.result.notebookId)}>
            Open notebook
          </button>
        </>
      )}
    </Dialog>
  );
}
