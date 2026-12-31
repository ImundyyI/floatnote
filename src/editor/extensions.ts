/** @file What a page can contain, and how typing Markdown and LaTeX turns into it. */
import { InputRule, type Extensions } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TableKit } from "@tiptap/extension-table";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import type { Node } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import type { KatexOptions } from "katex";
import { Drawing } from "../drawing/extension";

/** How equations are drawn. A mistake is shown in red instead of stopping the page. */
export const katexOptions: KatexOptions = { throwOnError: false, errorColor: "#f7768e" };

/** Called when the user clicks an equation. */
export type MathClick = (node: Node, pos: number) => void;

/**
 * Inline equations, typed as `$x^2$`. As in Pandoc, the dollar signs must touch the equation, so
 * that "$5 and $6" stays text.
 */
const Formula = InlineMath.extend({
  addInputRules() {
    return [
      new InputRule({
        find: /(^|[^$\\])\$([^\s$](?:[^$]*[^\s$\\])?)\$$/,
        handler: ({ state, range, match }) => {
          // The match can begin with the character before the dollar sign, which stays.
          const from = range.from + match[1]!.length;
          state.tr.replaceWith(from, range.to, this.type.create({ latex: match[2] }));
        },
      }),
    ];
  },
});

/** Equations on their own line, typed as `$$x^2$$`. */
const FormulaBlock = BlockMath.extend({
  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$([^$]+)\$\$$/,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match[1] }));
        },
      }),
    ];
  },
});

/**
 * Images, whose data is looked up when they are shown.
 * @param resolve - Turns a stored address into one the browser can show.
 * @returns The extension.
 */
const storedImage = (resolve: (src: string) => Promise<string | null>) =>
  Image.extend({
    addNodeView() {
      return ({ node }) => {
        const dom = document.createElement("img");
        dom.alt = node.attrs.alt ?? "";
        void resolve(node.attrs.src ?? "").then((url) => {
          if (url) dom.src = url;
          else dom.alt = "This picture is not on this device";
        });
        return { dom };
      };
    },
  });

/**
 * Lists everything a page can contain. Importing uses the same list as editing, so that both
 * agree on the format.
 * @param options - Settings for the editor. Leave them out when there is no editor on screen.
 * @param options.onMathClick - Called when the user clicks an equation.
 * @param options.resolveImage - Turns a stored image address into one the browser can show.
 * @param options.drawing - The drawing block, when it should be shown and not only stored.
 * @returns The extensions.
 */
export function pageExtensions(
  options: {
    onMathClick?: MathClick;
    resolveImage?: (src: string) => Promise<string | null>;
    drawing?: typeof Drawing;
  } = {},
): Extensions {
  return [
    StarterKit.configure({
      // Undo comes from the collaboration extension, which only undoes this device's edits.
      undoRedo: false,
      codeBlock: { enableTabIndentation: true },
      // PageEditor opens links, on Ctrl+click.
      link: { openOnClick: false, HTMLAttributes: { target: null, title: "Ctrl+click to open" } },
    }),
    Highlight.configure({ multicolor: true }),
    TextStyle,
    Color,
    Subscript,
    Superscript,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true } }),
    Formula.configure({ katexOptions, onClick: options.onMathClick }),
    FormulaBlock.configure({ katexOptions: { ...katexOptions, displayMode: true }, onClick: options.onMathClick }),
    storedImage(options.resolveImage ?? (async () => null)),
    options.drawing ?? Drawing,
    Markdown,
  ];
}

/** What stands for blocks without text. */
const LEAF_NAMES: Record<string, string> = { drawing: "Drawing", image: "Image" };

/**
 * Gives a page's plain text, with equations as LaTeX, for search and for naming untitled pages.
 * @param doc - The page's contents.
 * @returns The text.
 */
export function plainText(doc: Node): string {
  return doc.textBetween(0, doc.content.size, " ", (leaf) => leaf.attrs.latex ?? LEAF_NAMES[leaf.type.name] ?? " ").trim();
}

/**
 * Guesses whether pasted text was written as Markdown.
 * @param text - The pasted text.
 * @returns Whether it has typical Markdown syntax.
 */
export function looksLikeMarkdown(text: string): boolean {
  return [
    /^#{1,6} \S/m, // heading
    /^\s*([-*+]|\d+[.)]) \S.*\n\s*([-*+]|\d+[.)]) \S/m, // list of at least two entries
    /^```/m, // code block
    /^> \S/m, // quote
    /\*\*\S[^*]*\*\*/, // bold
    /\[[^\]]+\]\(\S+\)/, // link
    /^\|.+\|\s*\n\|[\s:|-]+\|/m, // table
    /\$\$[^$]+\$\$/, // equation on its own line
    /(^|[^$\\])\$[^\s$]([^$\n]*[^\s$\\])?\$(?!\d)/, // equation in a line
  ].some((pattern) => pattern.test(text));
}
