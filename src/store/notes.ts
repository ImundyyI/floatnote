/** @file Everything the interface can do with the user's notes. */
import * as Y from "yjs";
import {
  bySiblingOrder, emptyLibrary, pagesOf, sectionPath, visibleLibrary,
  type Kind, type Library, type Notebook, type Page, type Section,
} from "../model/library";
import { textOfPage } from "../editor/page-text";
import { PersistedDoc } from "./persisted-doc";
import { PAGE_PREFIX, type Storage } from "./storage";

/** Id of the notebook and of the section for quick notes. */
const QUICK_ID = "quick-notes";
/** A record in the library document. Each field merges on its own. */
type RecordMap = Y.Map<unknown>;

/** The smallest gap between two positions before their siblings are spread out again. */
const MIN_GAP = 1e-6;
/** The highest subpage level. */
const MAX_LEVEL = 2;

/** What the interface shows, replaced as a whole on every change. */
export interface Snapshot {
  /** Everything stored, including the trash. */
  raw: Library;
  /** What is not in the trash. */
  library: Library;
  /** Set when a change could not be saved, for the user to see. */
  saveError: string | null;
}

/** A page to add during an import. */
export interface NewPage {
  title: string;
  level: number;
  /** The page's contents as a Yjs update. */
  content: Uint8Array;
  text: string;
}

/** A section to add during an import. */
export interface NewSection {
  title: string;
  pages: NewPage[];
  children: NewSection[];
}

/** The user's notes: the library of notebooks, and the contents of each page. */
export class Notes {
  private snapshot: Snapshot = { raw: emptyLibrary, library: emptyLibrary, saveError: null };
  private readonly listeners = new Set<() => void>();
  /** The library document, set by {@link Notes.open}. */
  private persisted!: PersistedDoc;

  /**
   * Prepares empty notes. Use {@link Notes.open}.
   * @param storage - The database.
   * @param texts - Plain text of each page.
   */
  private constructor(
    readonly storage: Storage,
    private readonly texts: Map<string, string>,
  ) {}

  /**
   * Loads the user's notes.
   * @param storage - The database.
   * @returns The loaded notes.
   */
  static async open(storage: Storage): Promise<Notes> {
    const notes = new Notes(storage, await storage.loadTexts());
    notes.persisted = await PersistedDoc.open(storage, "library", notes.reportSaveError);
    for (const kind of ["notebook", "section", "page"] as const) notes.records(kind).observeDeep(notes.refresh);
    notes.refresh();
    return notes;
  }

  /**
   * Calls a function after every change.
   * @param listener - The function.
   * @returns A function that stops the calls.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Gives the current state.
   * @returns The same object until something changes.
   */
  readonly getSnapshot = (): Snapshot => this.snapshot;

  /**
   * Shows the user that a change could not be saved.
   * @param error - What went wrong.
   */
  private readonly reportSaveError = (error: unknown): void => {
    console.error(error);
    this.publish({ ...this.snapshot, saveError: error instanceof Error ? error.message : String(error) });
  };

  /**
   * Replaces the state and tells the interface.
   * @param snapshot - The new state.
   */
  private publish(snapshot: Snapshot): void {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }

  /** Rebuilds the state from the library document. */
  private readonly refresh = (): void => {
    /**
     * Reads every record of one kind.
     * @param kind - The kind.
     * @param defaults - Values for missing fields.
     * @returns The records.
     */
    const read = <T>(kind: Kind, defaults: Omit<T, "id">): T[] =>
      // Defaults cover fields that an older version of the app did not write.
      [...this.records(kind)].map(([id, record]) => ({ ...defaults, ...record.toJSON(), id }) as T);
    const item = { title: "", order: 0, deletedAt: null };
    const raw: Library = {
      notebooks: read<Notebook>("notebook", item),
      sections: read<Section>("section", { ...item, notebookId: "", parentId: null }),
      pages: read<Page>("page", { ...item, sectionId: "", level: 0 }),
    };
    this.publish({ ...this.snapshot, raw, library: visibleLibrary(raw) });
  };

  /**
   * The stored records of one kind.
   * @param kind - The kind.
   * @returns The records by id.
   */
  private records(kind: Kind): Y.Map<RecordMap> {
    return this.persisted.doc.getMap<RecordMap>(`${kind}s`);
  }

  /**
   * Runs several edits as one change.
   * @param edit - The edits.
   * @returns What the edits return.
   */
  private transact<T>(edit: () => T): T {
    return this.persisted.doc.transact(edit);
  }

  /**
   * Adds a record.
   * @param kind - Its kind.
   * @param fields - Its fields.
   * @param id - Its id, when it needs a certain one.
   * @returns Its id.
   */
  private add(kind: Kind, fields: Record<string, unknown>, id: string = crypto.randomUUID()): string {
    this.records(kind).set(id, new Y.Map(Object.entries({ deletedAt: null, ...fields })));
    return id;
  }

  /**
   * Changes fields of a record, leaving alone those that already have the value.
   * @param kind - Its kind.
   * @param id - Its id.
   * @param fields - The new values.
   */
  private set(kind: Kind, id: string, fields: Record<string, unknown>): void {
    const record = this.records(kind).get(id);
    if (!record) return;
    this.transact(() => {
      for (const [key, value] of Object.entries(fields)) if (record.get(key) !== value) record.set(key, value);
    });
  }

  /**
   * Finds a position for an item among its new siblings, making room if there is none.
   * @param kind - The kind of the siblings.
   * @param siblings - The siblings in display order, without the item itself.
   * @param beforeId - The sibling to go in front of, or null for the end.
   * @returns The position.
   */
  private placeBefore(kind: Kind, siblings: readonly { id: string; order: number }[], beforeId: string | null): number {
    const index = siblings.findIndex((s) => s.id === beforeId);
    const next = siblings[index];
    const previous = index < 0 ? siblings.at(-1) : siblings[index - 1];
    if (!next) return previous ? previous.order + 1 : 0;
    if (!previous) return next.order - 1;
    if (next.order - previous.order > MIN_GAP) return (previous.order + next.order) / 2;
    // Equal or nearly equal positions, from merged edits or many moves into the same spot.
    siblings.forEach((s, i) => this.set(kind, s.id, { order: i }));
    return index - 0.5;
  }

  /**
   * Lists sections that share a parent.
   * @param notebookId - Their notebook.
   * @param parentId - Their parent section, or null at the top level.
   * @param except - A section to leave out.
   * @returns The sections in display order.
   */
  private siblingSections(notebookId: string, parentId: string | null, except?: string): Section[] {
    return this.snapshot.library.sections
      .filter((s) => s.notebookId === notebookId && s.parentId === parentId && s.id !== except)
      .sort(bySiblingOrder);
  }

  /**
   * Creates a notebook with a first section and page, ready to write in.
   * @returns The new ids.
   */
  createNotebook(): { notebookId: string; sectionId: string; pageId: string } {
    return this.transact(() => {
      const order = this.placeBefore("notebook", this.snapshot.library.notebooks, null);
      const notebookId = this.add("notebook", { title: "New notebook", order: Number.isFinite(order) ? order : 0 });
      const sectionId = this.add("section", { title: "New section", order: 0, notebookId, parentId: null });
      const pageId = this.add("page", { title: "", order: 0, level: 0, sectionId });
      return { notebookId, sectionId, pageId };
    });
  }

  /**
   * Creates a section at the end of a notebook or of another section.
   * @param notebookId - The notebook.
   * @param parentId - The section to put it in, or null for the top level.
   * @returns The new id.
   */
  createSection(notebookId: string, parentId: string | null): string {
    return this.transact(() => {
      const order = this.placeBefore("section", this.siblingSections(notebookId, parentId), null);
      return this.add("section", { title: "New section", order, notebookId, parentId });
    });
  }

  /**
   * Creates an empty page at the end of a section.
   * @param sectionId - The section.
   * @returns The new id.
   */
  createPage(sectionId: string): string {
    return this.transact(() => {
      const order = this.placeBefore("page", pagesOf(this.snapshot.library, sectionId), null);
      return this.add("page", { title: "", order, level: 0, sectionId });
    });
  }

  /**
   * Finds an empty page to write something down quickly, in a notebook of its own.
   * @returns The page's id.
   */
  quickNote(): string {
    return this.transact(() => {
      const { notebooks, sections } = this.snapshot.raw;
      const section = sections.find((s) => s.id === QUICK_ID);
      if (!section) {
        // The ids are the same on every device, so that two devices never make two of these notebooks.
        if (!notebooks.some((n) => n.id === QUICK_ID)) {
          const siblings = this.snapshot.library.notebooks.filter((n) => Number.isFinite(n.order));
          this.add("notebook", { title: "Quick notes", order: this.placeBefore("notebook", siblings, null) }, QUICK_ID);
        }
        this.add("section", { title: "Notes", order: 0, notebookId: QUICK_ID, parentId: null }, QUICK_ID);
        this.set("notebook", QUICK_ID, { deletedAt: null });
      } else if (!this.snapshot.library.sections.some((s) => s.id === QUICK_ID)) {
        // It is in the trash. It comes back empty, and the pages the user threw away stay there.
        this.snapshot.raw.pages.filter((p) => p.sectionId === QUICK_ID && p.deletedAt === null).forEach((p) => this.trash("page", p.id));
        this.restore("section", QUICK_ID);
      }
      const unused = this.snapshot.library.pages.find((p) => p.sectionId === QUICK_ID && !p.title && this.texts.get(p.id) === "");
      if (unused) return unused.id;
      const id = this.createPage(QUICK_ID);
      this.setPageText(id, "");
      return id;
    });
  }

  /**
   * Renames an item.
   * @param kind - Its kind.
   * @param id - Its id.
   * @param title - The new title.
   */
  rename(kind: Kind, id: string, title: string): void {
    this.set(kind, id, { title });
  }

  /**
   * Indents a page as a subpage, or moves it back out.
   * @param id - The page.
   * @param change - 1 to indent, -1 to move out.
   */
  indentPage(id: string, change: 1 | -1): void {
    const page = this.snapshot.raw.pages.find((p) => p.id === id);
    if (page) this.set("page", id, { level: Math.min(MAX_LEVEL, Math.max(0, page.level + change)) });
  }

  /**
   * Moves a notebook among the others.
   * @param id - The notebook.
   * @param beforeId - The notebook to go in front of, or null for the end.
   */
  moveNotebook(id: string, beforeId: string | null): void {
    if (id === beforeId) return;
    const siblings = this.snapshot.library.notebooks.filter((n) => n.id !== id && Number.isFinite(n.order));
    this.transact(() => this.set("notebook", id, { order: this.placeBefore("notebook", siblings, beforeId) }));
  }

  /**
   * Moves a section, with everything in it, to a notebook or into another section.
   * @param id - The section.
   * @param notebookId - The notebook to move it to.
   * @param parentId - The section to put it in, or null for the top level.
   * @param beforeId - The section to go in front of, or null for the end.
   * @returns Whether it moved. A section cannot go inside itself.
   */
  moveSection(id: string, notebookId: string, parentId: string | null, beforeId: string | null): boolean {
    const { sections } = this.snapshot.raw;
    const byId = new Map(sections.map((s) => [s.id, s]));
    if (id === beforeId || sectionPath(byId, parentId).some((s) => s.id === id)) return false;
    this.transact(() => {
      const order = this.placeBefore("section", this.siblingSections(notebookId, parentId, id), beforeId);
      this.set("section", id, { parentId, order });
      // Subsections name their notebook too, so they all have to follow.
      for (const s of sections) {
        if (sectionPath(byId, s.id).some((above) => above.id === id)) this.set("section", s.id, { notebookId });
      }
    });
    return true;
  }

  /**
   * Moves a page.
   * @param id - The page.
   * @param sectionId - The section to move it to.
   * @param beforeId - The page to go in front of, or null for the end.
   */
  movePage(id: string, sectionId: string, beforeId: string | null): void {
    if (id === beforeId) return;
    const siblings = pagesOf(this.snapshot.library, sectionId).filter((p) => p.id !== id);
    this.transact(() => this.set("page", id, { sectionId, order: this.placeBefore("page", siblings, beforeId) }));
  }

  /**
   * Moves an item to the trash. What is inside it goes along, unchanged.
   * @param kind - Its kind.
   * @param id - Its id.
   */
  trash(kind: Kind, id: string): void {
    this.set(kind, id, { deletedAt: Date.now() });
  }

  /**
   * Takes an item out of the trash, along with the containers it needs to be visible.
   * @param kind - Its kind.
   * @param id - Its id.
   */
  restore(kind: Kind, id: string): void {
    const { sections, pages } = this.snapshot.raw;
    const sectionId = kind === "section" ? id : (pages.find((p) => p.id === id)?.sectionId ?? null);
    const path = kind === "notebook" ? [] : sectionPath(new Map(sections.map((s) => [s.id, s])), sectionId);
    this.transact(() => {
      this.set(kind, id, { deletedAt: null });
      for (const s of path) this.set("section", s.id, { deletedAt: null });
      if (path[0]) this.set("notebook", path[0].notebookId, { deletedAt: null });
    });
  }

  /**
   * Deletes an item and everything in it for good.
   * @param kind - Its kind.
   * @param id - Its id.
   */
  async purge(kind: Kind, id: string): Promise<void> {
    const { sections, pages } = this.snapshot.raw;
    const byId = new Map(sections.map((s) => [s.id, s]));
    const doomedSections = sections.filter((s) =>
      kind === "notebook" ? s.notebookId === id : kind === "section" && sectionPath(byId, s.id).some((a) => a.id === id),
    );
    const sectionIds = new Set(doomedSections.map((s) => s.id));
    const doomedPages = pages.filter((p) => (kind === "page" ? p.id === id : sectionIds.has(p.sectionId)));
    this.transact(() => {
      if (kind === "notebook") this.records("notebook").delete(id);
      doomedSections.forEach((s) => this.records("section").delete(s.id));
      doomedPages.forEach((p) => this.records("page").delete(p.id));
    });
    // Contents go last, so that an interruption never leaves a listed page without them.
    await this.flush();
    for (const page of doomedPages) {
      this.texts.delete(page.id);
      await this.storage.deletePage(pageDocName(page.id), page.id);
    }
  }

  /**
   * Opens a page's contents for editing.
   * @param pageId - The page.
   * @returns The document. The caller closes it.
   */
  openPage(pageId: string): Promise<PersistedDoc> {
    return PersistedDoc.open(this.storage, pageDocName(pageId), this.reportSaveError);
  }

  /**
   * Reads a page's contents without opening it.
   * @param pageId - The page.
   * @returns A copy of its document. Changes to it are not saved.
   */
  async readPage(pageId: string): Promise<Y.Doc> {
    const doc = new Y.Doc();
    const { updates } = await this.storage.loadUpdates(pageDocName(pageId));
    doc.transact(() => updates.forEach((update) => Y.applyUpdate(doc, update)));
    return doc;
  }

  /**
   * Plain text of every page, for search.
   * @returns The texts by page id.
   */
  pageTexts(): ReadonlyMap<string, string> {
    return this.texts;
  }

  /**
   * Updates a page's text for search.
   * @param pageId - The page.
   * @param text - Its plain text.
   */
  setPageText(pageId: string, text: string): void {
    if (this.texts.get(pageId) === text) return;
    this.texts.set(pageId, text);
    this.storage.putText(pageId, text).catch(this.reportSaveError);
    // Untitled pages are listed by their text.
    this.publish({ ...this.snapshot });
  }

  /**
   * Rebuilds the search text of pages that changed on another device.
   * @returns A promise that settles when every page has its text.
   */
  async indexTexts(): Promise<void> {
    const stored = await this.storage.textKeys();
    for (const { id } of this.snapshot.raw.pages) {
      if (stored.has(id)) continue;
      const doc = await this.readPage(id);
      const text = textOfPage(doc);
      doc.destroy();
      this.texts.set(id, text);
      await this.storage.putText(id, text);
    }
  }

  /**
   * Adds a whole notebook. Contents are stored first, so a failure adds nothing to the library.
   * @param title - The notebook's title.
   * @param sections - Its sections.
   * @returns The new notebook's id.
   */
  async addNotebook(title: string, sections: NewSection[]): Promise<string> {
    const stored = new Map<NewPage, string>();
    /**
     * Lists the pages of sections and their subsections.
     * @param list - The sections.
     * @returns The pages.
     */
    const all = (list: NewSection[]): NewPage[] => list.flatMap((s) => [...s.pages, ...all(s.children)]);
    for (const page of all(sections)) {
      const id = crypto.randomUUID();
      await this.storage.appendUpdate(pageDocName(id), page.content);
      await this.storage.putText(id, page.text);
      stored.set(page, id);
    }
    const id = this.transact(() => {
      const notebooks = this.snapshot.library.notebooks.filter((n) => Number.isFinite(n.order));
      const notebookId = this.add("notebook", { title, order: this.placeBefore("notebook", notebooks, null) });
      /**
       * Adds sections with their pages and subsections.
       * @param list - The sections.
       * @param parentId - The section they go in, or null for the top level.
       */
      const addSections = (list: NewSection[], parentId: string | null): void => {
        list.forEach((section, order) => {
          const sectionId = this.add("section", { title: section.title, order, notebookId, parentId });
          section.pages.forEach((page, i) => {
            const fields = { title: page.title, level: page.level, order: i, sectionId, deletedAt: null };
            this.records("page").set(stored.get(page)!, new Y.Map(Object.entries(fields)));
            this.texts.set(stored.get(page)!, page.text);
          });
          addSections(section.children, sectionId);
        });
      };
      addSections(sections, null);
      return notebookId;
    });
    await this.flush();
    return id;
  }

  /**
   * Waits until every change to the library has been written.
   * @returns A promise that settles when that is done.
   */
  flush(): Promise<void> {
    return this.persisted.flush();
  }

  /** Closes the library. */
  close(): void {
    this.persisted.close();
  }
}

/**
 * Names the document that holds a page's contents.
 * @param pageId - The page.
 * @returns The document's name.
 */
function pageDocName(pageId: string): string {
  return PAGE_PREFIX + pageId;
}
