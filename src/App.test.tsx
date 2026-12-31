import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { App } from "./App";
import { importNotebook, type ImportedNotebook } from "./import/onenote";
import { Assets } from "./store/assets";
import { Notes } from "./store/notes";
import { Storage } from "./store/storage";
import { Sync } from "./sync/sync";

let count = 0;
let notes: Notes;
let assets: Assets;
let storage: Storage;

beforeEach(async () => {
  localStorage.clear();
  storage = await Storage.open(`app-${count++}`);
  notes = await Notes.open(storage);
  assets = new Assets(storage);
});

const show = () => render(<App notes={notes} assets={assets} sync={new Sync(storage, { fetchImages: false })} backups={null} />);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** Chooses an entry from an item's menu. */
const choose = (item: string, entry: string) => {
  fireEvent.click(button(`Options for ${item}`));
  fireEvent.click(screen.getByRole("menuitem", { name: entry }));
};
/** Types a name into the open rename box. */
const nameIt = (name: string) => {
  const input = screen.getByRole("textbox", { name: "New name" });
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: "Enter" });
};

it("goes from an empty app to a named notebook, section, subsection and page", async () => {
  show();
  expect(screen.getByText("No notebooks yet")).toBeInTheDocument();
  fireEvent.click(button("Create your first notebook"));
  expect(screen.getByRole("textbox", { name: "New name" })).toHaveFocus();
  nameIt("Uni");
  choose("New section", "Rename");
  nameIt("Maths");
  choose("Maths", "New subsection");
  nameIt("Algebra");
  // The page list and the empty page both offer this.
  fireEvent.click(screen.getAllByRole("button", { name: "New page" })[0]!);
  fireEvent.change(screen.getByRole("textbox", { name: "Page title" }), { target: { value: "Groups" } });
  for (const name of ["Uni", "Maths", "Algebra", "Groups"]) expect(button(name)).toBeInTheDocument();
  expect(await screen.findByRole("toolbar")).toBeInTheDocument();
});

it("moves a page to the trash and restores it", () => {
  const { pageId } = notes.createNotebook();
  notes.rename("page", pageId, "Week 1");
  show();
  fireEvent.click(button("New section"));
  choose("Week 1", "Move to trash");
  expect(screen.queryByRole("button", { name: "Week 1" })).toBeNull();
  fireEvent.click(button("Trash (1)"));
  fireEvent.click(button("Restore"));
  expect(button("Week 1")).toBeInTheDocument();
});

it("asks before deleting for good", async () => {
  const { notebookId } = notes.createNotebook();
  notes.trash("notebook", notebookId);
  show();
  fireEvent.click(button("Trash (1)"));
  fireEvent.click(button("Delete"));
  expect(notes.getSnapshot().raw.notebooks).toHaveLength(1);
  fireEvent.click(button("Really delete?"));
  await waitFor(() => expect(notes.getSnapshot().raw.notebooks).toHaveLength(0));
});

it("finds an imported page by its text and opens it", async () => {
  const pixel = "iVBORw0KGgo=";
  const notebook: ImportedNotebook = {
    title: "Uni",
    problems: ["one thing"],
    sections: [
      {
        title: "Physics",
        pages: [],
        children: [
          {
            title: "Optics",
            children: [],
            pages: [
              {
                title: "Lenses",
                level: 1,
                html: `<p>The <strong>focal</strong> length</p><div data-type="block-math" data-latex="f=1"></div><img alt="A" src="data:image/png;base64,${pixel}">`,
              },
            ],
          },
        ],
      },
    ],
  };
  const result = await importNotebook(notes, assets, notebook);
  expect(result).toMatchObject({ title: "Uni", pageCount: 1, problems: ["one thing"] });

  show();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent.change(screen.getByRole("searchbox", { hidden: true }), { target: { value: "focal" } });
  const hit = screen.getByText("Uni › Physics › Optics").closest("button")!;
  expect(within(hit).getByText("Lenses")).toBeInTheDocument();
  fireEvent.click(hit);
  const page = await screen.findByLabelText("Page contents");
  expect(page.querySelector("strong")).toHaveTextContent("focal");
  expect(page.querySelector(".katex")).not.toBeNull();
  // The picture is stored on its own, and the page only refers to it.
  const { updates } = await notes.storage.loadUpdates(`page:${notes.getSnapshot().library.pages[0]!.id}`);
  const stored = updates.map((u) => new TextDecoder().decode(u)).join("");
  expect(stored).toContain("asset:");
  expect(stored).not.toContain(pixel);
});

it("opens and closes the notebook panels from the button", () => {
  const { container } = show();
  const shell = container.querySelector(".shell");
  fireEvent.click(button("Hide notebooks"));
  expect(shell).toHaveClass("panels-hidden");
  fireEvent.click(button("Show notebooks"));
  expect(shell).not.toHaveClass("panels-hidden");

  // A narrow screen, where they start closed and cover the page.
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  cleanup();
  const narrow = show().container.querySelector(".shell");
  fireEvent.click(button("Show notebooks"));
  expect(narrow).toHaveClass("drawer-open");
  // Opening a quick note goes straight to the page.
  fireEvent.click(button("Quick note"));
  expect(narrow).not.toHaveClass("drawer-open");
  expect(notes.getSnapshot().library.notebooks[0]!.title).toBe("Quick notes");
  Reflect.deleteProperty(window, "matchMedia");
});
