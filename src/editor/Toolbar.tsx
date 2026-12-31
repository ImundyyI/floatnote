import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import {
  Bold, Code, Highlighter, Image, Italic, Link, List, ListOrdered, ListTodo, Minus, Palette, PenLine, Quote,
  Redo2, RemoveFormatting, Sigma, SquareCode, Strikethrough, Subscript, Superscript, Table, Underline, Undo2, type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Popup } from "../components/Popup";
import { insertDrawing } from "../drawing/extension";
import type { EditorPrompts } from "./commands";

/** Highlighter colours. The text on them is dark. */
const HIGHLIGHTS = ["#e0af68", "#9ece6a", "#7dcfff", "#bb9af7", "#f7768e", "#ff9e64"];
/** Text colours, readable on the dark background. */
const COLORS = ["#7aa2f7", "#bb9af7", "#7dcfff", "#9ece6a", "#e0af68", "#f7768e"];

/**
 * One toolbar button.
 * @param props - Component props.
 * @param props.icon - Its icon.
 * @param props.label - What it does, shown as a tooltip.
 * @param props.active - Whether the text at the cursor has this format.
 * @param props.disabled - Whether it cannot be used now.
 * @param props.onClick - Called when it is pressed, with the button's position.
 * @returns The button.
 */
function Tool(props: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: (rect: DOMRect) => void;
}) {
  return (
    <button
      className="tool"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.active}
      disabled={props.disabled}
      // Keeps the selection, which the command acts on.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => props.onClick(event.currentTarget.getBoundingClientRect())}
    >
      <props.icon size={16} />
    </button>
  );
}

/**
 * The formatting buttons above a page, and table buttons while the cursor is in a table.
 * @param props - Component props.
 * @param props.editor - The page's editor.
 * @param props.prompts - Dialogs for equations and images.
 * @param props.onLink - Called to edit the link at the cursor.
 * @returns The toolbar.
 */
export function Toolbar({ editor, prompts, onLink }: { editor: Editor; prompts: EditorPrompts; onLink: () => void }) {
  const [palette, setPalette] = useState<{ kind: "highlight" | "color"; rect: DOMRect } | null>(null);
  // Only re-renders when one of these changes, not on every key press.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: ([1, 2, 3].find((level) => e.isActive("heading", { level })) ?? 0).toString(),
      active: Object.fromEntries(
        [
          "bold", "italic", "underline", "strike", "code", "highlight", "link", "subscript", "superscript",
          "bulletList", "orderedList", "taskList", "blockquote", "codeBlock", "table",
        ].map((name) => [name, e.isActive(name)]),
      ),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const { active } = state;
  /**
   * Starts a command that acts on the selection.
   * @returns The command chain.
   */
  const run = () => editor.chain().focus();

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Tool icon={Undo2} label="Undo (Ctrl+Z)" disabled={!state.canUndo} onClick={() => run().undo().run()} />
      <Tool icon={Redo2} label="Redo (Ctrl+Y)" disabled={!state.canRedo} onClick={() => run().redo().run()} />
      <select
        aria-label="Paragraph style"
        value={state.style}
        onChange={(event) => {
          const level = Number(event.target.value) as 0 | 1 | 2 | 3;
          if (level === 0) run().setParagraph().run();
          else run().setHeading({ level }).run();
        }}
      >
        <option value="0">Text</option>
        <option value="1">Heading 1</option>
        <option value="2">Heading 2</option>
        <option value="3">Heading 3</option>
      </select>
      <Tool icon={Bold} label="Bold (Ctrl+B)" active={active.bold} onClick={() => run().toggleBold().run()} />
      <Tool icon={Italic} label="Italic (Ctrl+I)" active={active.italic} onClick={() => run().toggleItalic().run()} />
      <Tool icon={Underline} label="Underline (Ctrl+U)" active={active.underline} onClick={() => run().toggleUnderline().run()} />
      <Tool icon={Strikethrough} label="Strikethrough (Ctrl+Shift+S)" active={active.strike} onClick={() => run().toggleStrike().run()} />
      <Tool icon={Highlighter} label="Highlight" active={active.highlight} onClick={(rect) => setPalette({ kind: "highlight", rect })} />
      <Tool icon={Palette} label="Text colour" onClick={(rect) => setPalette({ kind: "color", rect })} />
      <Tool icon={Code} label="Inline code (Ctrl+E)" active={active.code} onClick={() => run().toggleCode().run()} />
      <Tool icon={Subscript} label="Subscript (Ctrl+,)" active={active.subscript} onClick={() => run().toggleSubscript().run()} />
      <Tool icon={Superscript} label="Superscript (Ctrl+.)" active={active.superscript} onClick={() => run().toggleSuperscript().run()} />
      <Tool icon={Link} label="Link" active={active.link} onClick={onLink} />
      <Tool icon={RemoveFormatting} label="Clear formatting" onClick={() => run().unsetAllMarks().run()} />
      <span className="separator" />
      <Tool icon={List} label="Bullet list (Ctrl+Shift+8)" active={active.bulletList} onClick={() => run().toggleBulletList().run()} />
      <Tool icon={ListOrdered} label="Numbered list (Ctrl+Shift+7)" active={active.orderedList} onClick={() => run().toggleOrderedList().run()} />
      <Tool icon={ListTodo} label="Checklist (Ctrl+Shift+9)" active={active.taskList} onClick={() => run().toggleTaskList().run()} />
      <Tool icon={Quote} label="Quote (Ctrl+Shift+B)" active={active.blockquote} onClick={() => run().toggleBlockquote().run()} />
      <Tool icon={SquareCode} label="Code block (Ctrl+Alt+C)" active={active.codeBlock} onClick={() => run().toggleCodeBlock().run()} />
      <Tool icon={Sigma} label="Equation" onClick={() => prompts.math(false)} />
      <Tool
        icon={Table}
        label="Table"
        active={active.table}
        disabled={active.table}
        onClick={() => run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
      />
      <Tool icon={Image} label="Image" onClick={prompts.image} />
      <Tool icon={PenLine} label="Drawing" onClick={() => insertDrawing(editor)} />
      <Tool icon={Minus} label="Divider" onClick={() => run().setHorizontalRule().run()} />

      {active.table && (
        <div className="table-tools" role="group" aria-label="Table">
          <button onClick={() => run().addRowAfter().run()}>+ Row</button>
          <button onClick={() => run().addColumnAfter().run()}>+ Column</button>
          <button onClick={() => run().deleteRow().run()}>Delete row</button>
          <button onClick={() => run().deleteColumn().run()}>Delete column</button>
          <button onClick={() => run().toggleHeaderRow().run()}>Header</button>
          <button onClick={() => run().deleteTable().run()}>Delete table</button>
        </div>
      )}

      {palette && (
        <Popup rect={palette.rect} className="palette" role="menu" label="Colours" onClose={() => setPalette(null)}>
          {(palette.kind === "highlight" ? HIGHLIGHTS : COLORS).map((color) => (
            <button
              key={color}
              role="menuitem"
              aria-label={color}
              style={{ background: color }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (palette.kind === "highlight") run().setHighlight({ color }).run();
                else run().setColor(color).run();
                setPalette(null);
              }}
            />
          ))}
          <button
            role="menuitem"
            className="no-color"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (palette.kind === "highlight") run().unsetHighlight().run();
              else run().unsetColor().run();
              setPalette(null);
            }}
          >
            None
          </button>
        </Popup>
      )}
    </div>
  );
}
