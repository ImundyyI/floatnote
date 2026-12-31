/** @file Full-text search over page titles and contents. */
import { sectionPath, type Library, type Page } from "./library";

/** One search result. */
export interface SearchHit {
  page: Page;
  /** Where the page is, such as `Uni › Maths › Algebra`. */
  location: string;
  /** Text around the first match in the page's contents, or null when only the title matches. */
  snippet: { before: string; match: string; after: string } | null;
}

/** How much text to show before and after a match. */
const CONTEXT = 40;

/**
 * Finds the pages that contain every word of a query, in any order. Title matches come first.
 * @param library - The visible library.
 * @param texts - Plain text of each page, by page id.
 * @param query - What the user typed.
 * @param limit - The most results to return.
 * @returns The matching pages.
 */
export function search(library: Library, texts: ReadonlyMap<string, string>, query: string, limit = 50): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const notebooks = new Map(library.notebooks.map((n) => [n.id, n]));
  const sections = new Map(library.sections.map((s) => [s.id, s]));

  const inTitle: SearchHit[] = [];
  const inText: SearchHit[] = [];
  for (const page of library.pages) {
    const text = texts.get(page.id) ?? "";
    const title = page.title.toLowerCase();
    const body = text.toLowerCase();
    if (!words.every((w) => title.includes(w) || body.includes(w))) continue;

    const path = sectionPath(sections, page.sectionId);
    const notebook = notebooks.get(path[0]?.notebookId ?? "");
    const location = [notebook?.title, ...path.reverse().map((s) => s.title)].filter(Boolean).join(" › ");

    const word = words.find((w) => body.includes(w));
    const at = word ? body.indexOf(word) : -1;
    const snippet = word
      ? {
          before: (at > CONTEXT ? "…" : "") + text.slice(Math.max(0, at - CONTEXT), at),
          match: text.slice(at, at + word.length),
          after: text.slice(at + word.length, at + word.length + CONTEXT),
        }
      : null;
    (words.every((w) => title.includes(w)) ? inTitle : inText).push({ page, location, snippet });
  }
  return [...inTitle, ...inText].slice(0, limit);
}
