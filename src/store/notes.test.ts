import "fake-indexeddb/auto";
import { openDB } from "idb";
import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { buildSectionTree, listTrash, pagesOf, type SectionNode } from "../model/library";
import { Notes } from "./notes";
import { Storage } from "./storage";

let name = 0;
let storage: Storage;
let notes: Notes;

beforeEach(async () => {
  storage = await Storage.open(`test-${name++}`);
  notes = await Notes.open(storage);
});

/** Opens the same database again, as after restarting the app. */
const reopen = async () => {
  await notes.flush();
  return Notes.open(storage);
};
const library = () => notes.getSnapshot().library;
const titles = (nodes: SectionNode[]): string =>
  nodes.map((n) => n.section.title + (n.children.length ? `(${titles(n.children)})` : "")).join(",");
const tree = (notebookId: string) => titles(buildSectionTree(library(), notebookId));
/** Creates a titled section. */
const section = (notebookId: string, parentId: string | null, title: string) => {
  const id = notes.createSection(notebookId, parentId);
  notes.rename("section", id, title);
  return id;
};

describe("Notes", () => {
  it("opens a database from before sync", async () => {
    const doc = new Y.Doc();
    doc.getMap("notebooks").set("n", new Y.Map([["title", "Old"]]));
    const old = await openDB("before-sync", 1, {
      upgrade(db) {
        db.createObjectStore("updates", { autoIncrement: true }).createIndex("doc", "doc");
        db.createObjectStore("assets");
        db.createObjectStore("texts");
      },
    });
    await old.add("updates", { doc: "library", data: Y.encodeStateAsUpdate(doc) });
    old.close();
    storage = await Storage.open("before-sync");
    notes = await Notes.open(storage);
    expect(library().notebooks.map((n) => n.title)).toEqual(["Old"]);
    expect(await storage.connection()).toBeNull();
    notes.createNotebook();
    expect((await reopen()).getSnapshot().library.notebooks).toHaveLength(2);
  });

  it("keeps notebooks, sections and pages after a restart", async () => {
    const { notebookId, sectionId, pageId } = notes.createNotebook();
    notes.rename("notebook", notebookId, "Uni");
    notes.rename("page", pageId, "Week 1");
    section(notebookId, sectionId, "Sub");
    const { library: loaded } = (await reopen()).getSnapshot();
    expect(loaded.notebooks.map((n) => n.title)).toEqual(["Uni"]);
    expect(titles(buildSectionTree(loaded, notebookId))).toBe("New section(Sub)");
    expect(pagesOf(loaded, sectionId).map((p) => p.title)).toEqual(["Week 1"]);
  });

  it("keeps page contents after a restart, also when they are compacted", async () => {
    const { pageId } = notes.createNotebook();
    const page = await notes.openPage(pageId);
    // More edits than are kept separately.
    for (let i = 0; i < 150; i++) page.doc.getText("t").insert(i, "a");
    await page.flush();
    page.close();
    for (let i = 0; i < 2; i++) {
      const again = await (await reopen()).openPage(pageId);
      expect(again.doc.getText("t").toString()).toBe("a".repeat(150));
      again.close();
    }
    expect((await storage.loadUpdates(`page:${pageId}`)).keys).toHaveLength(1);
  });

  it("reorders sections and moves them with their subsections", () => {
    const { notebookId, sectionId } = notes.createNotebook();
    notes.rename("section", sectionId, "a");
    const b = section(notebookId, null, "b");
    const c = section(notebookId, b, "c");
    notes.moveSection(b, notebookId, null, sectionId);
    expect(tree(notebookId)).toBe("b(c),a");
    const other = notes.createNotebook().notebookId;
    notes.moveSection(b, other, null, null);
    expect(tree(notebookId)).toBe("a");
    expect(tree(other)).toBe("New section,b(c)");
    expect(notes.moveSection(b, other, c, null)).toBe(false);
  });

  it("keeps the order right through many moves into the same gap", () => {
    const { sectionId, pageId: first } = notes.createNotebook();
    const last = notes.createPage(sectionId);
    let [a, b] = [notes.createPage(sectionId), notes.createPage(sectionId)];
    for (let i = 0; i < 100; i++) {
      notes.movePage(a, sectionId, last);
      [a, b] = [b, a];
    }
    expect(pagesOf(library(), sectionId).map((p) => p.id)).toEqual([first, a, b, last]);
  });

  it("limits subpage levels", () => {
    const { pageId } = notes.createNotebook();
    for (let i = 0; i < 4; i++) notes.indentPage(pageId, 1);
    expect(library().pages[0]?.level).toBe(2);
  });

  it("keeps quick notes in one notebook, on every device, and uses an empty page again", async () => {
    const first = notes.quickNote();
    expect(notes.quickNote()).toBe(first);
    notes.setPageText(first, "Milk");
    const second = notes.quickNote();
    expect(second).not.toBe(first);
    notes = await reopen();
    expect(notes.quickNote()).toBe(second);
    const other = await Notes.open(await Storage.open(`test-${name++}`));
    other.quickNote();
    expect(library().notebooks.map((n) => n.id)).toEqual(other.getSnapshot().library.notebooks.map((n) => n.id));
  });

  it("starts quick notes afresh after they went to the trash", async () => {
    const page = notes.quickNote();
    notes.setPageText(page, "Old");
    const [notebook] = library().notebooks;
    notes.trash("notebook", notebook!.id);
    const next = notes.quickNote();
    expect(library().pages.map((p) => p.id)).toEqual([next]);
    expect(listTrash(notes.getSnapshot().raw).map((t) => t.item.id)).toEqual([page]);
    await notes.purge("notebook", notebook!.id);
    expect(library().pages).toHaveLength(0);
    notes.quickNote();
    expect(library().notebooks[0]!.title).toBe("Quick notes");
  });

  it("restores a page together with its deleted section and notebook", () => {
    const { notebookId, sectionId, pageId } = notes.createNotebook();
    notes.trash("page", pageId);
    notes.trash("section", sectionId);
    notes.trash("notebook", notebookId);
    expect(library().pages).toEqual([]);
    expect(listTrash(notes.getSnapshot().raw)).toHaveLength(3);
    notes.restore("page", pageId);
    expect(library().pages.map((p) => p.id)).toEqual([pageId]);
    expect(listTrash(notes.getSnapshot().raw)).toEqual([]);
  });

  it("purges a notebook with its contents and nothing else", async () => {
    const kept = notes.createNotebook();
    const { notebookId, sectionId } = notes.createNotebook();
    const pageId = notes.createPage(section(notebookId, sectionId, "sub"));
    const page = await notes.openPage(pageId);
    page.doc.getText("t").insert(0, "x");
    await page.flush();
    notes.setPageText(pageId, "x");
    await notes.purge("notebook", notebookId);
    const { raw } = notes.getSnapshot();
    expect(raw.notebooks.map((n) => n.id)).toEqual([kept.notebookId]);
    expect(raw.sections.map((s) => s.id)).toEqual([kept.sectionId]);
    expect(raw.pages.map((p) => p.id)).toEqual([kept.pageId]);
    expect((await storage.loadUpdates(`page:${pageId}`)).keys).toEqual([]);
    expect(await storage.loadTexts()).toEqual(new Map());
  });

  it("adds an imported notebook with contents and search text", async () => {
    const doc = new Y.Doc();
    doc.getText("t").insert(0, "hello");
    const page = { title: "P", level: 1, content: Y.encodeStateAsUpdate(doc), text: "hello" };
    const id = await notes.addNotebook("Uni", [
      { title: "Group", pages: [], children: [{ title: "A", pages: [page], children: [] }] },
    ]);
    expect(tree(id)).toBe("Group(A)");
    const added = library().pages[0]!;
    expect(added).toMatchObject({ title: "P", level: 1 });
    expect((await notes.openPage(added.id)).doc.getText("t").toString()).toBe("hello");
    expect((await reopen()).pageTexts().get(added.id)).toBe("hello");
  });

  it("tells the user when a change cannot be saved", async () => {
    storage.close();
    notes.createNotebook();
    await notes.flush();
    expect(notes.getSnapshot().saveError).toBeTruthy();
  });
});
