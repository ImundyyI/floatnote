import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * A dialog in the middle of the window.
 * @param props - Component props.
 * @param props.title - Its title.
 * @param props.onClose - Called to close it. Leave it out while it must stay open.
 * @param props.className - Extra classes.
 * @param props.children - The contents.
 * @returns The dialog.
 */
export function Dialog(props: { title: string; onClose?: () => void; className?: string; children: ReactNode }) {
  const { title, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // A modal dialog keeps the keyboard inside it, which the open attribute alone does not.
    const element = dialog.current;
    if (!element || element.open) return;
    element.showModal();
    // The browser would focus the close button, which comes first.
    element.querySelector<HTMLInputElement>("input:not([type=file], [readonly])")?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`panel dialog ${props.className ?? ""}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
      // A click on the dialog element itself, not its contents, is on the backdrop.
      onClick={(event) => event.target === event.currentTarget && onClose?.()}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          {onClose && (
            <button className="tool" aria-label="Close" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </header>
        {props.children}
      </div>
    </dialog>
  );
}
