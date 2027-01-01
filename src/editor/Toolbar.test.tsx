import { Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { pageExtensions } from "./extensions";
import { Toolbar } from "./Toolbar";

let editor: Editor;
afterEach(() => {
  cleanup();
  editor.destroy();
});

// The phone layout in editor.css finds strikethrough by this label too.
it.each([
  ["Bold", "strong"],
  ["Italic", "em"],
  ["Underline", "u"],
  ["Strikethrough", "s"],
])("%s formats the selected text, and removes the format again", (name, tag) => {
  // Undo and redo come from the collaboration extension, as in the app.
  editor = new Editor({ extensions: [...pageExtensions(), Collaboration.configure({ document: new Y.Doc() })] });
  editor.commands.setContent("<p>milk</p>");
  render(<Toolbar editor={editor} prompts={{ math: vi.fn(), image: vi.fn() }} onLink={vi.fn()} />);
  editor.commands.selectAll();
  const button = screen.getByRole("button", { name: new RegExp(`^${name}`) });
  fireEvent.click(button);
  expect(editor.getHTML()).toContain(`<${tag}>milk</${tag}>`);
  fireEvent.click(button);
  expect(editor.getHTML()).not.toContain(`<${tag}>`);
});
