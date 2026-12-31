/** @file Reads pages without opening them in the editor. */
import { getSchema } from "@tiptap/core";
import { yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { CONTENT_FIELD } from "./content-field";
import { pageExtensions, plainText } from "./extensions";

/** What a page can contain. */
export const pageSchema = getSchema(pageExtensions());

/**
 * Gives a stored page's plain text, for search.
 * @param doc - The page's document. Use a copy, because reading drops anything the schema does not know.
 * @returns The text.
 */
export function textOfPage(doc: Y.Doc): string {
  return plainText(yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(CONTENT_FIELD), pageSchema));
}
