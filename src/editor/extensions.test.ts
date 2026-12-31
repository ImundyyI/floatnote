import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { findSlashCommands } from "./commands";
import { looksLikeMarkdown, pageExtensions, plainText } from "./extensions";
import { normaliseUrl } from "./prompts";

let editor: Editor;
afterEach(() => editor?.destroy());

/** Opens an editor and types into it one character at a time, as a user would. */
function type(text: string): Editor {
  editor = new Editor({ extensions: pageExtensions(), content: "" });
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, char, () => editor.state.tr));
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
  }
  return editor;
}
/** The first block, without the empty line the editor keeps at the end. */
const firstBlock = () => editor.getHTML().replace(/<p><\/p>$/, "");

describe("typing", () => {
  it.each([
    ["**bold** ", "<strong>bold</strong>"],
    ["*italic* ", "<em>italic</em>"],
    ["~~gone~~ ", "<s>gone</s>"],
    ["==marked== ", "<mark>marked</mark>"],
    ["`code` ", "<code>code</code>"],
    ["# Title", "<h1>Title</h1>"],
    ["- item", "<li><p>item</p></li>"],
    ["1. item", "<ol"],
    ["[ ] task", 'data-checked="false"'],
    ["> quote", "<blockquote>"],
    ["area $\\pi r^2$ ", 'area <span data-latex="\\pi r^2" data-type="inline-math"></span>'],
    ["$$E=mc^2$$", '<div data-latex="E=mc^2" data-type="block-math"></div>'],
  ])("%s", (text, html) => {
    type(text);
    expect(firstBlock()).toContain(html);
  });

  it("leaves prices alone", () => {
    type("from $5 to $6 or 7 $");
    expect(firstBlock()).toBe("<p>from $5 to $6 or 7 $</p>");
  });
});

describe("Markdown", () => {
  it("parses pasted Markdown with equations, tables and checklists", () => {
    editor = new Editor({ extensions: pageExtensions() });
    const source = "## Title\n\nText **bold** and $x^2$\n\n$$\n\\int f\n$$\n\n- [x] done\n\n| a | b |\n| - | - |\n| 1 | 2 |\n";
    editor.commands.setContent(source, { contentType: "markdown" });
    const html = editor.getHTML();
    for (const part of ["<h2>Title</h2>", "<strong>bold</strong>", 'data-latex="x^2"', 'data-latex="\\int f"', 'data-checked="true"', "<table"]) {
      expect(html).toContain(part);
    }
  });

  it.each([
    ["# Title", true], ["- a\n- b", true], ["a **b** c", true], ["see $x^2$", true], ["```\ncode\n```", true],
    ["just text", false], ["- one dash", false], ["costs $5 or $6", false], ["2 * 3 * 4", false], ["snake_case_name", false],
  ])("recognises %j: %s", (text, expected) => {
    expect(looksLikeMarkdown(text)).toBe(expected);
  });
});

it("includes equations in the search text", () => {
  type("area $\\pi r$ ");
  expect(plainText(editor.state.doc)).toBe("area \\pi r");
});

it("finds slash commands by title and keyword", () => {
  expect(findSlashCommands("head").map((c) => c.title)).toEqual(["Heading 1", "Heading 2", "Heading 3"]);
  expect(findSlashCommands("latex").map((c) => c.title)).toEqual(["Equation", "Inline equation"]);
  expect(findSlashCommands("zzz")).toEqual([]);
});

it("completes addresses", () => {
  expect(normaliseUrl(" example.com ")).toBe("https://example.com");
  expect(normaliseUrl("http://a.b")).toBe("http://a.b");
  expect(normaliseUrl("me@example.com")).toBe("mailto:me@example.com");
  expect(normaliseUrl("")).toBe("");
});
