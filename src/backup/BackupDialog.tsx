import { useState, useSyncExternalStore } from "react";
import { Dialog } from "../components/Dialog";
import { countPages, listNotebooks, type SavedNotebook } from "./archive";
import { backupTime, type Backups, type BackupState } from "./backups";

/**
 * Writes the time of a backup the way the user's system does.
 * @param name - The backup's file name.
 * @returns The date and time.
 */
const timeOf = (name: string) =>
  backupTime(name).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Names the state of backups in a few words.
 * @param state - The state.
 * @returns The name.
 */
export function backupLabel(state: BackupState): string {
  if (!state.folder) return "Backups are off";
  if (state.error) return "Backup problem";
  return "Backups";
}

/**
 * Turns backups on or off, and brings notebooks back from one.
 * @param props - Component props.
 * @param props.backups - The user's backups.
 * @param props.onOpen - Called with a restored notebook when the user wants to see it.
 * @param props.onClose - Called to close the dialog.
 * @returns The dialog.
 */
export function BackupDialog(props: { backups: Backups; onOpen: (notebookId: string) => void; onClose: () => void }) {
  const { backups } = props;
  const state = useSyncExternalStore(backups.subscribe, backups.getSnapshot);
  const [opened, setOpened] = useState<{ name: string; zip: Uint8Array; notebooks: SavedNotebook[] } | null>(null);
  const [restored, setRestored] = useState<{ title: string; notebookId: string; missing: number } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Runs something that can fail, one at a time.
   * @param action - What to run.
   */
  const attempt = async (action: () => Promise<void>) => {
    setWorking(true);
    setError(null);
    setRestored(null);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
    setWorking(false);
  };
  const busy = working || state.busy;

  return (
    <Dialog title="Backups" className="backups" onClose={props.onClose}>
      {(error ?? state.error) && (
        <p className="error" role="alert">
          {error ?? state.error}
        </p>
      )}
      {!state.folder ? (
        <>
          <p>
            FloatNote can save a copy of all your notes to a folder every day. Sync also copies deletions to all your
            devices, and a backup lets you undo even those.
          </p>
          <p>A folder on another drive also protects you if this computer breaks.</p>
          <button className="primary" disabled={busy} onClick={() => void backups.choose()}>
            Choose folder
          </button>
        </>
      ) : opened ? (
        <>
          <p>
            Backup from <strong>{timeOf(opened.name)}</strong>. Restoring adds a copy of the notebook and leaves your
            current notes as they are.
          </p>
          <ul className="trash">
            {opened.notebooks.map((notebook, i) => (
              <li key={i}>
                <span>
                  {notebook.title} <span className="muted">{pages(countPages(notebook.sections))}</span>
                </span>
                <button
                  disabled={busy}
                  onClick={() =>
                    void attempt(async () => {
                      const result = await backups.restore(opened.name, opened.zip, notebook);
                      setRestored({ title: notebook.title, ...result });
                    })
                  }
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
          {restored && (
            <p role="status">
              Restored <strong>{restored.title}</strong>
              {restored.missing > 0 && `, but ${restored.missing} of its pictures were not in the backup folder`}.{" "}
              <button onClick={() => props.onOpen(restored.notebookId)}>Open notebook</button>
            </p>
          )}
          <button onClick={() => setOpened(null)}>Back</button>
        </>
      ) : (
        <>
          <p>
            A backup is made every day to <span className="path">{state.folder}</span>. All are kept for 30 days, and
            after that one per month. Each also has your pages as Markdown files.
          </p>
          <div className="sync-actions">
            <button className="primary" disabled={busy} onClick={() => void backups.backUpNow()}>
              {state.busy ? "Backing up…" : "Back up now"}
            </button>
            <button disabled={busy} onClick={() => void backups.choose()}>
              Change folder
            </button>
            <button disabled={busy} onClick={() => void attempt(() => backups.turnOff())}>
              Turn off
            </button>
          </div>
          <h3>Restore from a backup</h3>
          {state.backups.length === 0 && <p className="muted">There are no backups yet.</p>}
          <ul className="trash">
            {state.backups.map((name) => (
              <li key={name}>
                <span>{timeOf(name)}</span>
                <button
                  disabled={busy}
                  aria-label={`Open backup from ${timeOf(name)}`}
                  onClick={() =>
                    void attempt(async () => {
                      const zip = await backups.read(name);
                      setOpened({ name, zip, notebooks: listNotebooks(zip) });
                    })
                  }
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

/**
 * Writes a number of pages.
 * @param count - The number.
 * @returns The text.
 */
function pages(count: number): string {
  return count === 1 ? "1 page" : `${count} pages`;
}
