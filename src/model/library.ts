/**
 * @file The notebook hierarchy: notebooks hold sections, sections can hold subsections, and
 * either can hold pages. Records are flat and refer to their parent by id, so that two
 * devices can move or edit different items without touching the same record.
 */

/** A top-level notebook. */
export interface Notebook {
  id: string;
  title: string;
}

/** A section, or a subsection when `parentId` names another section. */
export interface Section {
  id: string;
  notebookId: string;
  parentId: string | null;
  title: string;
  /** Position among siblings, lowest first. */
  order: number;
}

/** A page inside a section or subsection. */
export interface Page {
  id: string;
  sectionId: string;
  title: string;
  /** Position within the section, lowest first. */
  order: number;
}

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

/** A library with nothing in it, as on first launch. */
export const emptyLibrary: Library = { notebooks: [], sections: [], pages: [] };

/**
 * Orders siblings by position, then by id so every device shows ties the same way.
 * @param a - First sibling.
 * @param a.id - Its id.
 * @param a.order - Its position.
 * @param b - Second sibling.
 * @param b.id - Its id.
 * @param b.order - Its position.
 * @returns A negative, zero or positive number, as `Array.sort` expects.
 */
function bySiblingOrder(a: { id: string; order: number }, b: { id: string; order: number }): number {
  return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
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
    const pages = library.pages.filter((p) => p.sectionId === section.id).sort(bySiblingOrder);
    return { section, children, pages };
  }

  const roots = sections.filter((s) => s.parentId === null).map(toNode);
  const ids = new Set(sections.map((s) => s.id));
  // Missing parents first, so their subtrees stay whole; whatever is left after that is a loop.
  for (const s of sections) if (!visited.has(s.id) && !ids.has(s.parentId!)) roots.push(toNode(s));
  for (const s of sections) if (!visited.has(s.id)) roots.push(toNode(s));
  return roots;
}
