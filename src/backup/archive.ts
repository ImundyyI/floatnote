/**
 * @file The contents of one backup, a zip file with:
 * - every page as Markdown, in folders like the notebooks, readable without FloatNote
 * - `restore/`, from which FloatNote can bring notebooks back exactly as they were
 *
 * Pictures are not inside. They go next to the backups, in `images/`, where all of them share one copy.
 */
import { MarkdownManager } from "@tiptap/markdown";
import { yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate } from "fflate";
import * as Y from "yjs";
import { CONTENT_FIELD } from "../editor/content-field";
import { drawStroke, strokesOf, toSvg } from "../drawing/strokes";
import { pageExtensions, plainText } from "../editor/extensions";
import { pageSchema, textOfPage } from "../editor/page-text";
import { buildSectionTree, type SectionNode } from "../model/library";
import type { NewSection, Notes } from "../store/notes";

/** The file that lists what can be restored. */
const INDEX = "restore/index.json";

/** A page as listed in the index. */
interface SavedPage {
  title: string;
  level: number;
  /** The file with its contents. */
  file: string;
}

/** A section as listed in the index. */
interface SavedSection {
  title: string;
  pages: SavedPage[];
  children: SavedSection[];
}

/** A notebook as listed in the index. */
export interface SavedNotebook {
  title: string;
  sections: SavedSection[];
}

/** File endings by media type. */
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/avif": "avif",
};

/**
 * Names a picture's file.
 * @param hash - The hash of its contents.
 * @param type - Its media type.
 * @returns The name.
 */
export function imageName(hash: string, type: string): string {
  return `${hash}.${EXTENSIONS[type] ?? "bin"}`;
}

/**
 * Tells a picture's media type from its file name.
 * @param name - The name.
 * @returns The type.
 */
export function imageType(name: string): string {
  const extension = name.split(".").at(-1);
  return Object.keys(EXTENSIONS).find((type) => EXTENSIONS[type] === extension) ?? "";
}

/**
 * Finds the pictures a page shows.
 * @param doc - The page's document.
 * @returns The hashes of their contents.
 */
export function imagesOf(doc: Y.Doc): string[] {
  const text = doc.getXmlFragment(CONTENT_FIELD).toString();
  return [...text.matchAll(/asset:([0-9a-f]{64})/g)].map((match) => match[1]!);
}

/**
 * Makes a title usable as a file name on every system, with a number to keep the order.
 * @param index - The position among its siblings.
 * @param title - The title.
 * @returns The name.
 */
export function fileName(index: number, title: string): string {
  const safe = title
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, " ")
    .replace(/\s+/g, " ")
    .slice(0, 60)
    // Windows drops these at the end of a name.
    .replace(/[. ]+$/, "")
    .trim();
  return `${String(index + 1).padStart(2, "0")} ${safe || "Untitled"}`;
}

/** Turns pages into Markdown, set up once because that takes a while. */
let markdown: MarkdownManager | null = null;

/**
 * Writes a page as Markdown.
 * @param title - Its title.
 * @param doc - Its document. Use a copy, because reading drops anything the schema does not know.
 * @param imageFiles - File names of pictures, by hash.
 * @param depth - How many folders up from the page the zip file starts.
 * @returns The Markdown, and the page's drawings as SVG files by name, which go beside it.
 */
export function toMarkdown(
  title: string,
  doc: Y.Doc,
  imageFiles: ReadonlyMap<string, string>,
  depth: number,
): { text: string; drawings: Map<string, string> } {
  markdown ??= new MarkdownManager({ extensions: pageExtensions() });
  const content = yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(CONTENT_FIELD), pageSchema);
  let body: string;
  try {
    body = markdown.serialize(content.toJSON());
  } catch (error) {
    // Only the readable copy suffers. The one for restoring does not depend on this.
    console.warn(error);
    body = plainText(content);
  }
  // Right when the zip is unpacked into a folder of its own, beside `images`.
  const images = `${"../".repeat(depth + 1)}images/`;
  body = body.replace(/asset:([0-9a-f]{64})/g, (_, hash: string) => images + (imageFiles.get(hash) ?? hash));
  const drawings = new Map<string, string>();
  body = body.replace(/\(drawing:([0-9a-f-]{36})\)/g, (_, id: string) => {
    const strokes = strokesOf(doc, id).toArray().flatMap((data) => drawStroke(data) ?? []);
    drawings.set(`${id}.svg`, toSvg(strokes));
    return `(${id}.svg)`;
  });
  return { text: `# ${title || "Untitled page"}\n\n${body}\n`, drawings };
}

/**
 * Packs all notes that are not in the trash.
 * @param notes - The notes.
 * @returns The zip file, and the file names of the pictures it refers to, by hash.
 */
export async function packNotes(notes: Notes): Promise<{ zip: Uint8Array; images: Map<string, string> }> {
  const { library } = notes.getSnapshot();
  const chunks: Uint8Array[] = [];
  const images = new Map<string, string>();
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  /**
   * Adds a file to the zip.
   * @param name - Its path.
   * @param data - Its contents.
   */
  const add = (name: string, data: Uint8Array) => {
    const file = new ZipDeflate(name);
    zip.add(file);
    file.push(data, true);
  };
  let count = 0;

  /**
   * Packs sections and everything in them.
   * @param nodes - The sections.
   * @param folder - The folder their own folders go in.
   * @returns Their entries for the index.
   */
  const pack = async (nodes: SectionNode[], folder: string[]): Promise<SavedSection[]> => {
    const saved: SavedSection[] = [];
    for (const [i, node] of nodes.entries()) {
      const path = [...folder, fileName(i, node.section.title)];
      const pages: SavedPage[] = [];
      for (const [j, page] of node.pages.entries()) {
        // Waiting for each page also keeps the window responsive.
        const doc = await notes.readPage(page.id);
        for (const hash of imagesOf(doc)) {
          const asset = images.has(hash) ? undefined : await notes.storage.getAsset(hash);
          if (asset) images.set(hash, imageName(hash, asset.type));
        }
        const file = `restore/${++count}.bin`;
        add(file, Y.encodeStateAsUpdate(doc));
        const { text, drawings } = toMarkdown(page.title, doc, images, path.length);
        add(`${[...path, fileName(j, page.title)].join("/")}.md`, strToU8(text));
        for (const [name, svg] of drawings) add([...path, name].join("/"), strToU8(svg));
        doc.destroy();
        pages.push({ title: page.title, level: page.level, file });
      }
      saved.push({ title: node.section.title, pages, children: await pack(node.children, path) });
    }
    return saved;
  };

  const notebooks: SavedNotebook[] = [];
  for (const [i, notebook] of library.notebooks.entries()) {
    const sections = await pack(buildSectionTree(library, notebook.id), [fileName(i, notebook.title)]);
    notebooks.push({ title: notebook.title, sections });
  }
  add(INDEX, strToU8(JSON.stringify({ version: 1, notebooks })));
  zip.end();
  const whole = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return { zip: whole, images };
}

/**
 * Lists the notebooks in a backup.
 * @param zip - The backup.
 * @returns The notebooks.
 */
export function listNotebooks(zip: Uint8Array): SavedNotebook[] {
  const index = unzipSync(zip, { filter: (file) => file.name === INDEX })[INDEX];
  if (!index) throw new Error("This file is not a FloatNote backup.");
  const { version, notebooks } = JSON.parse(strFromU8(index)) as { version: number; notebooks: SavedNotebook[] };
  if (version !== 1) throw new Error("This backup was made by a newer version of FloatNote. Update the app first.");
  return notebooks;
}

/**
 * Counts pages, including those in subsections.
 * @param sections - The sections to count in.
 * @returns The number of pages.
 */
export function countPages(sections: SavedSection[]): number {
  return sections.reduce((sum, s) => sum + s.pages.length + countPages(s.children), 0);
}

/**
 * Reads one notebook from a backup.
 * @param zip - The backup.
 * @param notebook - The notebook, from {@link listNotebooks}.
 * @returns Its sections, ready to add, and the pictures on its pages.
 */
export function unpackNotebook(zip: Uint8Array, notebook: SavedNotebook): { sections: NewSection[]; images: Set<string> } {
  const files = unzipSync(zip, { filter: (file) => file.name.startsWith("restore/") });
  const images = new Set<string>();
  /**
   * Reads sections and everything in them.
   * @param sections - Their entries in the index.
   * @returns The sections.
   */
  const read = (sections: SavedSection[]): NewSection[] =>
    sections.map((section) => ({
      title: section.title,
      pages: section.pages.map(({ title, level, file }) => {
        const content = files[file];
        if (!content) throw new Error(`The backup is damaged: the page "${title}" is missing.`);
        const doc = new Y.Doc();
        Y.applyUpdate(doc, content);
        imagesOf(doc).forEach((hash) => images.add(hash));
        const text = textOfPage(doc);
        doc.destroy();
        return { title, level, content, text };
      }),
      children: read(section.children),
    }));
  return { sections: read(notebook.sections), images };
}
