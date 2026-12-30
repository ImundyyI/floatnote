import { describe, expect, it } from "vitest";
import { buildSectionTree, emptyLibrary, type Library, type Section, type SectionNode } from "./library";

const section = (id: string, parentId: string | null = null, order = 0, notebookId = "n"): Section => ({
  id, notebookId, parentId, order, title: id,
});
const withSections = (...sections: Section[]): Library => ({ ...emptyLibrary, sections });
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
    expect(shape(buildSectionTree(withSections(section("a"), section("x", null, 0, "other")), "n"))).toBe("a");
  });
  it("keeps a subtree whose parent is missing", () => {
    expect(shape(buildSectionTree(withSections(section("a", "b"), section("b", "gone")), "n"))).toBe("b(a)");
  });
  it("keeps sections whose parents form a loop, once each", () => {
    expect(shape(buildSectionTree(withSections(section("a", "b"), section("b", "a")), "n"))).toBe("a(b)");
  });
  it("attaches pages to their section in order", () => {
    const pages = [
      { id: "p2", sectionId: "a", title: "", order: 2 },
      { id: "p1", sectionId: "a", title: "", order: 1 },
    ];
    const [node] = buildSectionTree({ ...withSections(section("a")), pages }, "n");
    expect(node?.pages.map((p) => p.id)).toEqual(["p1", "p2"]);
  });
});
