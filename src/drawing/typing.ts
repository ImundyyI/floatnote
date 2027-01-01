/**
 * @file Keeps the system from typing on the page while the user draws. Scribble on iPad types into any
 * editable text under the pencil, even behind something else, and a drawing always has the page behind it.
 */
import type { Editor } from "@tiptap/core";
import { matches } from "../web/media";

/**
 * Makes a page read-only and puts the keyboard away, on devices with a touch screen. Call it while the press
 * that starts a stroke is handled: Safari checks again before it types, so that is early enough.
 * @param editor - The page's editor.
 * @returns A function that lets the user type again.
 */
export function pauseTyping(editor: Editor): () => void {
  // Without a touch screen there is no Scribble, and a user with a mouse may want to go on typing.
  if (!matches("(any-pointer: coarse)")) return () => {};
  // The title is a field of its own, and close enough to a drawing at the top of the page.
  const title = editor.view.dom.closest(".page")?.querySelector<HTMLInputElement>(".page-title");
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  // The text did not change, so there is no update to report.
  editor.setEditable(false, false);
  if (title) title.readOnly = true;
  return () => {
    editor.setEditable(true, false);
    if (title) title.readOnly = false;
  };
}
