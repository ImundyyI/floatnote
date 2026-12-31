/** @file The drawing block. The page's text only holds its id, and the strokes are next to the text in the same document. */
import { Node, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as PageNode } from "@tiptap/pm/model";
import { fromBase64, toBase64 } from "lib0/buffer";
import type * as Y from "yjs";
import { strokesOf } from "./strokes";

/** Drawings as pages store them. {@link pageExtensions} uses this, so that every reader knows them. */
export const Drawing = Node.create({
  name: "drawing",
  group: "block",
  atom: true,
  draggable: false,

  /**
   * Lists what is stored with a drawing.
   * @returns The attributes.
   */
  addAttributes() {
    return {
      id: { default: null, parseHTML: (e) => e.dataset.drawing, renderHTML: ({ id }) => ({ "data-drawing": id }) },
      // Only set on the clipboard, where the page's document is not at hand.
      strokes: {
        default: null,
        parseHTML: (e) => e.dataset.strokes ?? null,
        renderHTML: ({ strokes }) => (strokes === null ? {} : { "data-strokes": strokes }),
      },
    };
  },
  /**
   * Recognises drawings in HTML.
   * @returns The rules.
   */
  parseHTML() {
    return [{ tag: "div[data-drawing]" }];
  },
  /**
   * Writes a drawing as HTML.
   * @param props - What to write.
   * @param props.HTMLAttributes - Its attributes.
   * @returns The element.
   */
  renderHTML({ HTMLAttributes }) {
    return ["div", HTMLAttributes];
  },
  /**
   * Writes a drawing as Markdown. Backups replace the address with a picture.
   * @param node - The drawing.
   * @returns The Markdown.
   */
  renderMarkdown: (node) => `![Drawing](drawing:${node.attrs?.id})`,
});

/** The drawing that was just added, which opens ready to draw in. */
let newDrawing: string | null = null;

/**
 * Tells whether a drawing was just added. Only says so once.
 * @param id - The drawing's id.
 * @returns Whether it was.
 */
export function takeNewDrawing(id: string): boolean {
  if (id !== newDrawing) return false;
  // Later, because React may ask twice while it builds the block.
  setTimeout(() => (newDrawing = null));
  return true;
}

/**
 * Adds an empty drawing at the cursor, with a line below to go on writing.
 * @param editor - The page's editor.
 */
export function insertDrawing(editor: Editor): void {
  newDrawing = crypto.randomUUID();
  editor.chain().focus().insertContent([{ type: "drawing", attrs: { id: newDrawing } }, { type: "paragraph" }]).run();
}

/**
 * Changes every drawing in copied content.
 * @param slice - The content.
 * @param change - Gives a drawing's new attributes.
 * @returns The changed content.
 */
function mapDrawings(slice: Slice, change: (attrs: PageNode["attrs"]) => PageNode["attrs"]): Slice {
  /**
   * Goes through a list of blocks and everything in them.
   * @param fragment - The blocks.
   * @returns The changed blocks.
   */
  const map = (fragment: Fragment): Fragment => {
    const nodes: PageNode[] = [];
    fragment.forEach((node) =>
      nodes.push(node.type.name === "drawing" ? node.type.create(change(node.attrs)) : node.copy(map(node.content))),
    );
    return Fragment.from(nodes);
  };
  return new Slice(map(slice.content), slice.openStart, slice.openEnd);
}

/**
 * Puts the strokes of copied drawings on the clipboard.
 * @param doc - The page's document.
 * @param slice - What is copied.
 * @returns The content with strokes.
 */
export function packDrawings(doc: Y.Doc, slice: Slice): Slice {
  return mapDrawings(slice, (attrs) => ({
    ...attrs,
    strokes: strokesOf(doc, attrs.id).toArray().map(toBase64).join(" "),
  }));
}

/**
 * Takes the strokes of pasted drawings from the clipboard. Each becomes a drawing of its own, also
 * when it is pasted next to the original.
 * @param doc - The page's document.
 * @param slice - What is pasted.
 * @returns The content without strokes.
 */
export function unpackDrawings(doc: Y.Doc, slice: Slice): Slice {
  return mapDrawings(slice, (attrs) => {
    const strokes = attrs.strokes as string | null;
    // Not from the clipboard, so its strokes are still where the id says.
    if (strokes === null) return attrs;
    const id = crypto.randomUUID();
    if (strokes) strokesOf(doc, id).push(strokes.split(" ").map(fromBase64));
    return { id, strokes: null };
  });
}
