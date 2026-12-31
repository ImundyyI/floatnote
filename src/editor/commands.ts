/** @file What the `/` menu offers. */
import type { Editor } from "@tiptap/core";
import { insertDrawing } from "../drawing/extension";

/** Commands that first ask the user for something. */
export interface EditorPrompts {
  /** Asks for an equation, on its own line or inside the text. */
  math: (block: boolean) => void;
  /** Asks for an image file. */
  image: () => void;
}

/** One entry of the `/` menu. */
export interface SlashCommand {
  title: string;
  /** What to type to get the same thing, or a short explanation. */
  hint: string;
  /** Other words that find this entry. */
  keywords: string;
  run: (editor: Editor, prompts: EditorPrompts) => void;
}

/**
 * Makes the entry for a heading.
 * @param level - The heading level.
 * @returns The entry.
 */
const heading = (level: 1 | 2 | 3): SlashCommand => ({
  title: `Heading ${level}`,
  hint: "#".repeat(level),
  keywords: `h${level} title`,
  run: (editor) => editor.chain().focus().setHeading({ level }).run(),
});

/** Every entry, in display order. */
export const slashCommands: SlashCommand[] = [
  { title: "Text", hint: "Plain", keywords: "paragraph", run: (e) => e.chain().focus().setParagraph().run() },
  heading(1),
  heading(2),
  heading(3),
  { title: "Bullet list", hint: "-", keywords: "dot point ul", run: (e) => e.chain().focus().toggleBulletList().run() },
  { title: "Numbered list", hint: "1.", keywords: "ol ordered", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { title: "Checklist", hint: "[ ]", keywords: "todo task checkbox", run: (e) => e.chain().focus().toggleTaskList().run() },
  { title: "Equation", hint: "$$", keywords: "math latex formula block", run: (_, prompts) => prompts.math(true) },
  { title: "Inline equation", hint: "$", keywords: "math latex formula", run: (_, prompts) => prompts.math(false) },
  {
    title: "Table",
    hint: "3 × 3",
    keywords: "grid",
    run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  { title: "Image", hint: "File", keywords: "picture photo", run: (_, prompts) => prompts.image() },
  { title: "Drawing", hint: "Pen", keywords: "sketch handwriting pencil ink", run: insertDrawing },
  { title: "Quote", hint: ">", keywords: "blockquote", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { title: "Code block", hint: "```", keywords: "program", run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { title: "Divider", hint: "---", keywords: "line hr rule", run: (e) => e.chain().focus().setHorizontalRule().run() },
];

/**
 * Finds the entries that match what the user typed after the slash.
 * @param query - What the user typed.
 * @returns The entries, those whose title starts with it first.
 */
export function findSlashCommands(query: string): SlashCommand[] {
  const q = query.toLowerCase();
  const starts = slashCommands.filter((c) => c.title.toLowerCase().startsWith(q));
  const contains = slashCommands.filter((c) => !starts.includes(c) && `${c.title} ${c.keywords}`.toLowerCase().includes(q));
  return [...starts, ...contains];
}
