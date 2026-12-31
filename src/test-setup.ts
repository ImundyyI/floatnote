import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no dialogs, and Vitest cannot read its blobs.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true;
};
Element.prototype.scrollIntoView ??= () => {};
URL.createObjectURL = () => "blob:test";

afterEach(cleanup);
