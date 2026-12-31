/**
 * @file The notebook hierarchy: notebooks hold sections, sections can hold subsections, and
 * either can hold pages. Records are flat and refer to their parent by id, so that two
 * devices can move or edit different items without touching the same record.
 */

/** What every record has. */
interface Item {
  id: string;
  title: string;
  /** Position among siblings, lowest first. Fractions make room between two neighbours. */
  order: number;
  /** When it was moved to the trash, in milliseconds since 1970, or null. */
  deletedAt: number | null;
}

/** A top-level notebook. */
export type Notebook = Item;

/** A section, or a subsection when `parentId` names another section. */
export interface Section extends Item {
  notebookId: string;
  parentId: string | null;
}

/** A page inside a section or subsection. */
export interface Page extends Item {
  sectionId: string;
  /** Indentation as a subpage, from 0 to 2. */
  level: number;
}

/** Which kind of record something is. */
export type Kind = "notebook" | "section" | "page";

/** Everything the user has, as flat lists. */
export interface Library {
  notebooks: readonly Notebook[];
  sections: readonly Section[];
  pages: readonly Page[];
}

/** A section together with its subsections and pages, ready to display. */
export interface SectionNode {
  section: Section;
  children: SectionNode[];
  pages: Page[];
}

/** Something in the trash. */
export interface TrashItem {
  kind: Kind;
  item: Item;
}

/** A library with nothing in it, as on first launch. */
export const emptyLibrary: Library = { notebooks: [], sections: [], pages: [] };

/** Id of the notebook and section that show notes whose own container no longer exists. */
export const RECOVERED_ID = "recovered";

/**
 * Orders siblings by position, then by id so every device shows ties the same way.
 * @param a - First sibling.
 * @param b - Second sibling.
 * @returns A negative, zero or positive number, as `Array.sort` expects.
 */
export function bySiblingOrder(a: Item, b: Item): number {
  return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Lists a section and the sections above it, nearest first.
 * @param sections - Every section, by id.
 * @param id - The section to start from.
 * @returns The chain, which ends early at a missing parent or a loop.
 */
export function sectionPath(sections: ReadonlyMap<string, Section>, id: string | null): Section[] {
  const path: Section[] = [];
  for (let s = id === null ? undefined : sections.get(id); s && !path.includes(s); ) {
    path.push(s);
    s = s.parentId === null ? undefined : sections.get(s.parentId);
  }
  return path;
}

/**
 * Leaves out what is in the trash, along with everything inside it.
 *
 * Merging offline edits can leave a section or page whose container was permanently deleted on
 * another device. Those are shown in a "Recovered notes" notebook, because hiding them would
 * look like lost notes.
 * @param raw - The library as stored.
 * @returns The library to display.
 */
export function visibleLibrary(raw: Library): Library {
  const allNotebooks = new Map(raw.notebooks.map((n) => [n.id, n]));
  const allSections = new Map(raw.sections.map((s) => [s.id, s]));
  let recoveredSections = false;
  const recoveredPages: Page[] = [];

  const sections: Section[] = [];
  for (const section of raw.sections) {
    if (sectionPath(allSections, section.id).some((s) => s.deletedAt !== null)) continue;
    const notebook = allNotebooks.get(section.notebookId);
    if (notebook?.deletedAt != null) continue;
    if (!notebook) recoveredSections = true;
    sections.push(notebook ? section : { ...section, notebookId: RECOVERED_ID });
  }

  const shown = new Set(sections.map((s) => s.id));
  const pages: Page[] = [];
  for (const page of raw.pages) {
    if (page.deletedAt !== null) continue;
    if (shown.has(page.sectionId)) pages.push(page);
    else if (!allSections.has(page.sectionId)) recoveredPages.push({ ...page, sectionId: RECOVERED_ID });
  }

  const notebooks = raw.notebooks.filter((n) => n.deletedAt === null).sort(bySiblingOrder);
  const recovered = { id: RECOVERED_ID, title: "Recovered notes", order: Infinity, deletedAt: null };
  if (recoveredSections || recoveredPages.length > 0) notebooks.push(recovered);
  if (recoveredPages.length > 0) sections.push({ ...recovered, notebookId: RECOVERED_ID, parentId: null });
  return { notebooks, sections, pages: [...pages, ...recoveredPages] };
}

/**
 * Lists what the user put in the trash, newest first. Things inside a deleted item are not
 * listed on their own, unless they were deleted separately.
 * @param raw - The library as stored.
 * @returns The trash.
 */
export function listTrash(raw: Library): TrashItem[] {
  const items: TrashItem[] = [
    ...raw.notebooks.map((item) => ({ kind: "notebook" as const, item })),
    ...raw.sections.map((item) => ({ kind: "section" as const, item })),
    ...raw.pages.map((item) => ({ kind: "page" as const, item })),
  ];
  return items
    .filter(({ item }) => item.deletedAt !== null)
    .sort((a, b) => b.item.deletedAt! - a.item.deletedAt!);
}

/**
 * Builds the section tree of one notebook.
 *
 * Sections that cannot be reached from the top, because their parent is missing or they form
 * a loop, are shown at the top level. Merging offline edits can produce both, and hiding the
 * section would look like lost notes.
 * @param library - The library to read from.
 * @param notebookId - The notebook whose sections are wanted.
 * @returns The notebook's top-level sections, in display order.
 */
export function buildSectionTree(library: Library, notebookId: string): SectionNode[] {
  const sections = library.sections.filter((s) => s.notebookId === notebookId).sort(bySiblingOrder);
  const visited = new Set<string>();

  /**
   * Builds the node for a section and everything below it.
   * @param section - The section to expand.
   * @returns The finished node.
   */
  function toNode(section: Section): SectionNode {
    visited.add(section.id);
    const children: SectionNode[] = [];
    for (const child of sections) {
      // The visited check ends the walk when parents form a loop.
      if (child.parentId === section.id && !visited.has(child.id)) children.push(toNode(child));
    }
    return { section, children, pages: pagesOf(library, section.id) };
  }

  const roots = sections.filter((s) => s.parentId === null).map(toNode);
  const ids = new Set(sections.map((s) => s.id));
  // Missing parents first, so their subtrees stay whole; whatever is left after that is a loop.
  for (const s of sections) if (!visited.has(s.id) && !ids.has(s.parentId!)) roots.push(toNode(s));
  for (const s of sections) if (!visited.has(s.id)) roots.push(toNode(s));
  return roots;
}

/**
 * Lists the pages of a section.
 * @param library - The library to read from.
 * @param sectionId - The section.
 * @returns Its pages, in display order.
 */
export function pagesOf(library: Library, sectionId: string): Page[] {
  return library.pages.filter((p) => p.sectionId === sectionId).sort(bySiblingOrder);
}
