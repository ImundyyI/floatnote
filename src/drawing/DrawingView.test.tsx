import { Editor } from "@tiptap/core";
import { EditorContent, ReactNodeViewRenderer } from "@tiptap/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { pageExtensions } from "../editor/extensions";
import { DrawingView } from "./DrawingView";
import { Drawing, insertDrawing } from "./extension";
import { strokesOf } from "./strokes";

let editor: Editor;
let doc: Y.Doc;
let touchScreen: boolean;

beforeEach(() => {
  touchScreen = true;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: touchScreen && query === "(any-pointer: coarse)" }));
  // There is no real pointer to capture.
  Object.assign(SVGElement.prototype, { setPointerCapture: () => {} });
  doc = new Y.Doc();
  const drawing = Drawing.extend({ addOptions: () => ({ doc }), addNodeView: () => ReactNodeViewRenderer(DrawingView) });
  editor = new Editor({ extensions: pageExtensions({ drawing }) });
});
afterEach(() => {
  editor.destroy();
  vi.unstubAllGlobals();
});

/** Shows the page with its title and toolbar. */
const open = () => {
  render(
    <div className="page">
      <input className="page-title" aria-label="Title" />
      <div className="toolbar">
        <button aria-label="Undo (Ctrl+Z)" />
        <button aria-label="Bold (Ctrl+B)" />
      </div>
      <EditorContent editor={editor} />
    </div>,
  );
};
/** Opens a page that already had a drawing. */
const openExisting = () => {
  editor.commands.setContent([{ type: "drawing", attrs: { id: "x" } }, { type: "paragraph" }]);
  open();
  return screen.findByRole("img", { name: "Drawing" });
};
/** Sends a pointer event, which jsdom has no class for. */
const press = (element: Element, pointerType: string, type = "pointerdown") =>
  act(() => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true });
    element.dispatchEvent(Object.assign(event, { pointerType, pointerId: pointerType === "pen" ? 1 : 2, pressure: 0.5 }));
  });
/** Tells whether the system could type on the page, in the text or in the title. */
const typable = () => [editor.view.dom.getAttribute("contenteditable") === "true", !screen.getByLabelText<HTMLInputElement>("Title").readOnly];

it("leaves the system nowhere to type from the moment the pencil comes down", async () => {
  const drawing = await openExisting();
  expect(typable()).toEqual([true, true]);
  let during: boolean[] = [];
  // Runs in the same press, before React renders.
  drawing.addEventListener("pointerdown", () => (during = typable()));
  press(drawing, "pen");
  expect(during).toEqual([false, false]);
  press(drawing, "pen", "pointerup");
  expect(typable()).toEqual([false, false]);
  expect(strokesOf(doc, "x")).toHaveLength(1);
});

it("does not type into the line below a new drawing", async () => {
  open();
  act(() => insertDrawing(editor));
  await screen.findByRole("toolbar", { name: "Drawing" });
  expect(typable()).toEqual([false, false]);
});

it("lets the user type again with the press that leaves the drawing", async () => {
  const drawing = await openExisting();
  press(drawing, "pen");
  press(drawing, "pen", "pointerup");
  press(screen.getByLabelText("Undo (Ctrl+Z)"), "touch");
  expect(typable()).toEqual([false, false]);
  let during: boolean[] = [];
  const text = editor.view.dom.querySelector("p")!;
  text.addEventListener("pointerdown", () => (during = typable()));
  press(text, "touch");
  expect(during).toEqual([true, true]);
});

it.each(["a formatting button", "Escape", "deleting the drawing"])("lets the user type again after %s", async (how) => {
  press(await openExisting(), "pen");
  press(screen.getByRole("img", { name: "Drawing" }), "pen", "pointerup");
  expect(typable()).toEqual([false, false]);
  if (how === "Escape") fireEvent.keyDown(window, { key: "Escape" });
  else if (how === "a formatting button") press(screen.getByLabelText(/^Bold/), "touch");
  else fireEvent.click(screen.getByLabelText("Delete drawing"));
  // React cleans up after a deleted drawing a moment later.
  await vi.waitFor(() => expect(typable()).toEqual([true, true]));
});

it("ignores a palm beside the drawing during a stroke", async () => {
  const drawing = await openExisting();
  press(drawing, "pen");
  press(editor.view.dom.querySelector("p")!, "touch");
  expect(typable()).toEqual([false, false]);
});

it("leaves the page alone on a computer without a touch screen", async () => {
  touchScreen = false;
  press(await openExisting(), "mouse");
  expect(typable()).toEqual([true, true]);
});
