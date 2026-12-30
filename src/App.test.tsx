import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { App } from "./App";
import { emptyLibrary, type Library } from "./model/library";

const sample: Library = {
  notebooks: [{ id: "n", title: "Uni" }],
  sections: [
    { id: "s", notebookId: "n", parentId: null, title: "Signals", order: 0 },
    { id: "t", notebookId: "n", parentId: "s", title: "Fourier", order: 0 },
  ],
  pages: [{ id: "p", sectionId: "t", title: "Week 1", order: 0 }],
};

it("shows an empty state on first launch", () => {
  render(<App library={emptyLibrary} />);
  expect(screen.getByText("No notebooks yet")).toBeInTheDocument();
});

it("shows notebooks, sections, subsections and pages", () => {
  render(<App library={sample} />);
  for (const title of ["Uni", "Signals", "Fourier", "Week 1"]) expect(screen.getByText(title)).toBeInTheDocument();
});

it("opens and closes the notebook panel from the button", () => {
  render(<App library={emptyLibrary} />);
  const panel = screen.getByRole("navigation");
  fireEvent.click(screen.getByRole("button", { name: "Notebooks" }));
  expect(panel).toHaveClass("open");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(panel).not.toHaveClass("open");
});
