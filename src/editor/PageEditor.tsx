import type { Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { Placeholder } from "@tiptap/extensions";
import { Selection } from "@tiptap/pm/state";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type * as Y from "yjs";
import { DrawingView } from "../drawing/DrawingView";
import { Drawing, packDrawings, unpackDrawings } from "../drawing/extension";
import type { Assets } from "../store/assets";
import { matches } from "../web/media";
import type { EditorPrompts } from "./commands";
import { CONTENT_FIELD } from "./content-field";
import { looksLikeMarkdown, pageExtensions, plainText } from "./extensions";
import { openLink } from "./open-link";
import { LinkPrompt, MathPrompt } from "./prompts";
import { SlashMenu, SlashMenuView } from "./slash-menu";
import { Toolbar } from "./Toolbar";

/** How long typing must pause before the search text is updated. */
const TEXT_DELAY_MS = 500;

/** An open dialog. */
type Prompt =
  | { kind: "math"; rect: DOMRect; latex: string; block: boolean; pos: number | null }
  | { kind: "link"; rect: DOMRect; url: string };

/**
 * Finds the cursor on screen.
 * @param editor - The editor.
 * @returns Its position in window coordinates.
 */
function cursorRect(editor: Editor): DOMRect {
  const { left, top, bottom } = editor.view.coordsAtPos(editor.state.selection.from);
  return new DOMRect(left, top, 0, bottom - top);
}

/**
 * The editor for one page.
 * @param props - Component props.
 * @param props.doc - The page's document.
 * @param props.assets - Where images are stored.
 * @param props.onText - Called with the page's plain text after changes.
 * @param props.onReady - Called with the editor once it exists.
 * @returns The toolbar and the page.
 */
export function PageEditor(props: {
  doc: Y.Doc;
  assets: Assets;
  onText: (text: string) => void;
  onReady: (editor: Editor) => void;
}) {
  const { doc, assets } = props;
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [slashMenu] = useState(() => new SlashMenu());
  // The options below outlive a render, so they look the editor up when they run.
  const live = useRef<Editor | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const reportText = useEffectEvent(props.onText);
  const reportReady = useEffectEvent(props.onReady);

  /**
   * Stores image files and puts them on the page.
   * @param editor - The editor.
   * @param files - The files. Others than images are ignored.
   * @param pos - Where to put them, or undefined for the cursor.
   * @returns Whether there was an image.
   */
  const insertImages = (editor: Editor, files: Iterable<File>, pos?: number): boolean => {
    const images = [...files].filter((file) => file.type.startsWith("image/"));
    void Promise.all(images.map((file) => assets.save(file))).then((sources) => {
      const nodes = sources.map((src) => ({ type: "image", attrs: { src } }));
      if (nodes.length > 0) editor.chain().focus().insertContentAt(pos ?? editor.state.selection.from, nodes).run();
    });
    return images.length > 0;
  };

  const editor: Editor | null = useEditor(
    {
      extensions: [
        ...pageExtensions({
          resolveImage: (src) => assets.url(src),
          drawing: Drawing.extend({
            addOptions: () => ({ doc }),
            addNodeView: () => ReactNodeViewRenderer(DrawingView),
          }),
          onMathClick: (node, pos) => {
            const dom = live.current?.view.nodeDOM(pos) as HTMLElement | null;
            const rect = dom?.getBoundingClientRect();
            const block = node.type.name === "blockMath";
            if (rect) setPrompt({ kind: "math", rect, latex: node.attrs.latex, block, pos });
          },
        }),
        Collaboration.configure({ document: doc, field: CONTENT_FIELD }),
        Placeholder.configure({ placeholder: "Write, or type / for more" }),
        slashMenu.extension,
      ],
      editorProps: {
        attributes: { "aria-label": "Page contents" },
        transformCopied: (slice) => packDrawings(doc, slice),
        transformPasted: (slice) => unpackDrawings(doc, slice),
        handlePaste: (_, event) => {
          const editor = live.current;
          const data = event.clipboardData;
          if (!editor || !data) return false;
          // Spreadsheets and browsers add a picture next to the real contents, so HTML wins.
          if (data.types.includes("text/html")) return false;
          if (insertImages(editor, data.files)) return true;
          const text = data.getData("text/plain");
          if (editor.isActive("codeBlock") || !looksLikeMarkdown(text)) return false;
          return editor.commands.insertContent(text, { contentType: "markdown" });
        },
        handleDrop: (view, event, _slice, moved) => {
          const editor = live.current;
          if (!editor || moved || !event.dataTransfer?.files.length) return false;
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
          return insertImages(editor, event.dataTransfer.files, pos);
        },
        handleClick: (_, __, event) => {
          const url = (event.target as Element).closest("a")?.href;
          // A touch screen has no Ctrl key to hold.
          if (!url || !(event.ctrlKey || event.metaKey || matches("(pointer: coarse)"))) return false;
          openLink(url);
          return true;
        },
      },
    },
    [doc],
  );

  useEffect(() => {
    live.current = editor;
    if (!editor) return;
    reportReady(editor);
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Reports the text once typing pauses. */
    const onUpdate = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        reportText(plainText(editor.state.doc));
      }, TEXT_DELAY_MS);
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
      // The page is closing, so report what the timer was still waiting to.
      if (timer !== undefined) {
        clearTimeout(timer);
        reportText(plainText(editor.state.doc));
      }
    };
  }, [editor]);

  const prompts = useMemo<EditorPrompts>(
    () => ({
      math: (block) => {
        if (!editor) return;
        // Turns selected text into an equation.
        const { from, to } = editor.state.selection;
        const latex = editor.state.doc.textBetween(from, to, " ");
        setPrompt({ kind: "math", rect: cursorRect(editor), latex, block, pos: null });
      },
      image: () => filePicker.current?.click(),
    }),
    [editor],
  );
  useEffect(() => {
    slashMenu.prompts = prompts;
  }, [slashMenu, prompts]);

  if (!editor) return null;

  /**
   * Writes the equation from the dialog to the page.
   * @param latex - The equation. An empty one is removed.
   */
  const saveMath = (latex: string) => {
    if (prompt?.kind !== "math") return;
    const { block, pos } = prompt;
    const chain = editor.chain().focus();
    if (pos === null) {
      const node = { type: block ? "blockMath" : "inlineMath", attrs: { latex } };
      // The empty line gives the cursor somewhere to go.
      if (latex) chain.insertContent(block ? [node, { type: "paragraph" }] : node).run();
    } else if (latex) {
      (block ? chain.updateBlockMath({ latex, pos }) : chain.updateInlineMath({ latex, pos }))
        // The click selected the equation, and typing now would replace it. Go on after it.
        .command(({ tr }) => {
          tr.setSelection(Selection.near(tr.doc.resolve(pos + 1)));
          return true;
        })
        .run();
    } else {
      (block ? chain.deleteBlockMath({ pos }) : chain.deleteInlineMath({ pos })).run();
    }
    setPrompt(null);
  };

  /**
   * Writes the link from the dialog to the page.
   * @param url - The address. An empty one removes the link.
   */
  const saveLink = (url: string) => {
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!url) chain.unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive("link")) {
      // Nothing to turn into a link, so insert the address itself.
      chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
    } else chain.setLink({ href: url }).run();
    setPrompt(null);
  };

  return (
    <>
      <Toolbar
        editor={editor}
        prompts={prompts}
        onLink={() => setPrompt({ kind: "link", rect: cursorRect(editor), url: editor.getAttributes("link").href ?? "" })}
      />
      <EditorContent editor={editor} className="page-content" />
      <SlashMenuView menu={slashMenu} />
      {prompt?.kind === "math" && <MathPrompt {...prompt} onSave={saveMath} onClose={() => setPrompt(null)} />}
      {prompt?.kind === "link" && <LinkPrompt {...prompt} onSave={saveLink} onClose={() => setPrompt(null)} />}
      <input
        ref={filePicker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          insertImages(editor, event.target.files ?? []);
          // Allows choosing the same file again.
          event.target.value = "";
        }}
      />
    </>
  );
}
