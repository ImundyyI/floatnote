import { expect, it } from "vitest";
import type { Library } from "./library";
import { search } from "./search";

const base = { order: 0, deletedAt: null };
const library: Library = {
  notebooks: [{ ...base, id: "n", title: "Uni" }],
  sections: [
    { ...base, id: "s", notebookId: "n", parentId: null, title: "Maths" },
    { ...base, id: "t", notebookId: "n", parentId: "s", title: "Algebra" },
  ],
  pages: [
    { ...base, id: "p", sectionId: "t", title: "Groups", level: 0 },
    { ...base, id: "q", sectionId: "s", title: "Fourier series", level: 0 },
  ],
};
const texts = new Map([["p", `${"x".repeat(60)} The Fourier transform of a group`], ["q", "Sines"]]);

it("matches every word, across title and text, title matches first", () => {
  expect(search(library, texts, "fourier").map((h) => h.page.id)).toEqual(["q", "p"]);
  expect(search(library, texts, "groups transform").map((h) => h.page.id)).toEqual(["p"]);
  expect(search(library, texts, "fourier missing")).toEqual([]);
});

it("shows where the page is and the text around the match", () => {
  const [, hit] = search(library, texts, "FOURIER");
  expect(hit?.location).toBe("Uni › Maths › Algebra");
  expect(hit?.snippet?.match).toBe("Fourier");
  expect(hit?.snippet?.before).toMatch(/^…x+ The $/);
});

it("returns nothing for an empty query", () => {
  expect(search(library, texts, "  ")).toEqual([]);
});
