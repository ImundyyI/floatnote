import { useState } from "react";
import type { TrashItem } from "../model/library";
import { Dialog } from "./Dialog";

/**
 * Lists deleted items, to restore them or delete them for good.
 * @param props - Component props.
 * @param props.items - The trash.
 * @param props.onRestore - Called with an item to restore.
 * @param props.onPurge - Called with items to delete for good.
 * @param props.onClose - Called to close the dialog.
 * @returns The dialog.
 */
export function TrashDialog(props: {
  items: TrashItem[];
  onRestore: (item: TrashItem) => void;
  onPurge: (items: TrashItem[]) => void;
  onClose: () => void;
}) {
  // Deleting for good cannot be undone, so it takes a second press. Holds the id, or "all".
  const [confirming, setConfirming] = useState<string | null>(null);

  /**
   * A button that asks before it deletes.
   * @param id - What it deletes: an item's id, or "all".
   * @param label - Its text before the first press.
   * @param items - The items to delete.
   * @returns The button.
   */
  const purgeButton = (id: string, label: string, items: TrashItem[]) =>
    confirming === id ? (
      <button
        className="danger"
        onClick={() => {
          setConfirming(null);
          props.onPurge(items);
        }}
      >
        Really delete?
      </button>
    ) : (
      <button onClick={() => setConfirming(id)}>{label}</button>
    );

  return (
    <Dialog title="Trash" onClose={props.onClose}>
      {props.items.length === 0 && <p className="muted">The trash is empty.</p>}
      <ul className="trash">
        {props.items.map((entry) => (
          <li key={entry.item.id}>
            <span>
              {entry.item.title || "Untitled page"} <span className="muted">{entry.kind}</span>
            </span>
            <button onClick={() => props.onRestore(entry)}>Restore</button>
            {purgeButton(entry.item.id, "Delete", [entry])}
          </li>
        ))}
      </ul>
      {props.items.length > 1 && purgeButton("all", "Empty trash", props.items)}
    </Dialog>
  );
}
