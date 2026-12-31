import { describe, expect, it } from "vitest";
import {
  buildSectionTree, emptyLibrary, listTrash, RECOVERED_ID, visibleLibrary,
  type Library, type Notebook, type Page, type Section, type SectionNode,
} from "./library";

const notebook = (id: string, deletedAt: number | null = null): Notebook => ({ id, title: id, order: 0, deletedAt });
const section = (id: string, parentId: string | null = null, order = 0, more: Partial<Section> = {}): Section => ({
  id, notebookId: "n", parentId, order, title: id, deletedAt: null, ...more,
});
const page = (id: string, sectionId: string, more: Partial<Page> = {}): Page => ({
  id, sectionId, title: id, order: 0, level: 0, deletedAt: null, ...more,
});
const withSections = (...sections: Section[]): Library => ({ ...emptyLibrary, sections });
const ids = (items: readonly { id: string }[]) => items.map((i) => i.id);
/** Reduces a tree to nested ids, such as `a(b,c)`. */
const shape = (nodes: SectionNode[]): string =>
  nodes.map((n) => n.section.id + (n.children.length ? `(${shape(n.children)})` : "")).join(",");

describe("buildSectionTree", () => {
  it("returns nothing for an empty library", () => {
    expect(buildSectionTree(emptyLibrary, "n")).toEqual([]);
  });
  it("nests subsections and orders siblings", () => {
    const lib = withSections(section("b", null, 2), section("a", null, 1), section("d", "a", 2), section("c", "a", 1));
    expect(shape(buildSectionTree(lib, "n"))).toBe("a(c,d),b");
  });
  it("breaks order ties by id, whatever the input order", () => {
    expect(shape(buildSectionTree(withSections(section("b"), section("a")), "n"))).toBe("a,b");
  });
  it("leaves out other notebooks", () => {
    const lib = withSections(section("a"), section("x", null, 0, { notebookId: "other" }));
    expect(shape(buildSectionTree(lib, "n"))).toBe("a");
  });
  it("keeps a subtree whose parent is missing", () => {
    expect(shape(buildSectionTree(withSections(section("a", "b"), section("b", "gone")), "n"))).toBe("b(a)");
  });
  it("keeps sections whose parents form a loop, once each", () => {
    expect(shape(buildSectionTree(withSections(section("a", "b"), section("b", "a")), "n"))).toBe("a(b)");
  });
  it("attaches pages to their section in order", () => {
    const pages = [page("p2", "a", { order: 2 }), page("p1", "a", { order: 1 })];
    const [node] = buildSectionTree({ ...withSections(section("a")), pages }, "n");
    expect(ids(node!.pages)).toEqual(["p1", "p2"]);
  });
});

describe("visibleLibrary", () => {
  it("hides everything inside a deleted notebook or section", () => {
    const visible = visibleLibrary({
      notebooks: [notebook("n"), notebook("gone", 1)],
      sections: [
        section("a"), section("b", null, 0, { deletedAt: 1 }), section("c", "b"),
        section("x", null, 0, { notebookId: "gone" }),
      ],
      pages: [page("p", "a"), page("q", "c"), page("r", "x"), page("s", "a", { deletedAt: 1 })],
    });
    expect(ids(visible.notebooks)).toEqual(["n"]);
    expect(ids(visible.sections)).toEqual(["a"]);
    expect(ids(visible.pages)).toEqual(["p"]);
  });
  it("recovers sections and pages whose container no longer exists", () => {
    const visible = visibleLibrary({
      notebooks: [notebook("n")],
      sections: [section("a", null, 0, { notebookId: "purged" })],
      pages: [page("p", "a"), page("q", "purged")],
    });
    expect(ids(visible.notebooks)).toEqual(["n", RECOVERED_ID]);
    expect(shape(buildSectionTree(visible, RECOVERED_ID))).toBe(`a,${RECOVERED_ID}`);
    expect(visible.pages.map((p) => p.sectionId)).toEqual(["a", RECOVERED_ID]);
  });
});

it("lists the trash newest first", () => {
  const raw = {
    notebooks: [notebook("n")],
    sections: [section("a", null, 0, { deletedAt: 5 })],
    pages: [page("p", "a"), page("q", "a", { deletedAt: 9 })],
  };
  expect(listTrash(raw).map(({ kind, item }) => `${kind}:${item.id}`)).toEqual(["page:q", "section:a"]);
});
