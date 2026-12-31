/** @file Turns what the desktop shell reads from a OneNote file into notes. */
import { generateJSON } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { invoke } from "@tauri-apps/api/core";
import * as Y from "yjs";
import { pageExtensions, plainText } from "../editor/extensions";
import { CONTENT_FIELD } from "../editor/content-field";
import { pageSchema } from "../editor/page-text";
import type { Assets } from "../store/assets";
import type { NewPage, NewSection, Notes } from "../store/notes";

/** A page from `src-tauri/src/onenote`. */
export interface ImportedPage {
  title: string;
  level: number;
  html: string;
}

/** A section or section group from `src-tauri/src/onenote`. */
export interface ImportedSection {
  title: string;
  pages: ImportedPage[];
  children: ImportedSection[];
}

/** A notebook from `src-tauri/src/onenote`. */
export interface ImportedNotebook {
  title: string;
  sections: ImportedSection[];
  problems: string[];
}

/** What an import did. */
export interface ImportResult {
  notebookId: string;
  title: string;
  pageCount: number;
  /** What was left out, in words the user can act on. */
  problems: string[];
}

const extensions = pageExtensions();

/**
 * Asks the desktop shell to read a OneNote file.
 * @param file - The file the user chose.
 * @returns Its contents.
 */
export async function readOneNoteFile(file: File): Promise<ImportedNotebook> {
  const data = new Uint8Array(await file.arrayBuffer());
  // Headers only carry plain ASCII, so the name is encoded.
  return invoke<ImportedNotebook>("import_onenote", data, { headers: { "file-name": encodeURIComponent(file.name) } });
}

/**
 * Converts one page, moving its pictures to the image store.
 * @param page - The page.
 * @param assets - The image store.
 * @returns The page, ready to add.
 */
async function convertPage(page: ImportedPage, assets: Assets): Promise<NewPage> {
  const html = new DOMParser().parseFromString(page.html, "text/html");
  for (const image of html.querySelectorAll("img")) {
    const [, type, data] = /^data:([^;]+);base64,(.*)$/s.exec(image.getAttribute("src") ?? "") ?? [];
    if (!type || !data) continue;
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    image.setAttribute("src", await assets.save(new Blob([bytes], { type })));
  }
  const json = generateJSON(html.body.innerHTML, extensions);
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(pageSchema, json, doc.getXmlFragment(CONTENT_FIELD));
  const content = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return { title: page.title, level: page.level, content, text: plainText(pageSchema.nodeFromJSON(json)) };
}

/**
 * Adds a notebook that was read from OneNote.
 * @param notes - Where to add it.
 * @param assets - The image store.
 * @param notebook - The notebook.
 * @param onProgress - Called after each page with how many are done, and the total.
 * @returns What was added.
 */
export async function importNotebook(
  notes: Notes,
  assets: Assets,
  notebook: ImportedNotebook,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<ImportResult> {
  /**
   * Counts pages, including those in subsections.
   * @param sections - The sections to count in.
   * @returns The number of pages.
   */
  const count = (sections: (ImportedSection | NewSection)[]): number =>
    sections.reduce((sum, s) => sum + s.pages.length + count(s.children), 0);
  const total = count(notebook.sections);
  const problems = [...notebook.problems];
  let done = 0;

  /**
   * Converts sections and everything in them.
   * @param sections - The sections.
   * @returns The converted sections.
   */
  const convert = async (sections: ImportedSection[]): Promise<NewSection[]> => {
    const converted: NewSection[] = [];
    for (const section of sections) {
      const pages: NewPage[] = [];
      for (const page of section.pages) {
        try {
          pages.push(await convertPage(page, assets));
        } catch (error) {
          // One odd page should not lose the rest of the notebook.
          console.error(error);
          problems.push(`"${page.title}" in section "${section.title}" was skipped: ${String(error)}`);
        }
        onProgress(++done, total);
      }
      converted.push({ title: section.title, pages, children: await convert(section.children) });
    }
    return converted;
  };

  const sections = await convert(notebook.sections);
  const notebookId = await notes.addNotebook(notebook.title, sections);
  return { notebookId, title: notebook.title, pageCount: count(sections), problems };
}
