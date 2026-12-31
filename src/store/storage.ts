/**
 * @file The on-device database, in IndexedDB. It holds three things:
 * - `updates`: Yjs changes, for the library and for each page's contents
 * - `assets`: images, under the hash of their contents
 * - `texts`: each page's plain text, only used for search and rebuilt when a page is edited
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

/** An image as stored. */
export interface Asset {
  type: string;
  data: ArrayBuffer;
}

/** The database layout. */
interface Schema extends DBSchema {
  updates: { key: number; value: { doc: string; data: Uint8Array }; indexes: { doc: string } };
  assets: { key: string; value: Asset };
  texts: { key: string; value: string };
}

/** Reads and writes the database. */
export class Storage {
  /**
   * Wraps an opened database. Use {@link Storage.open}.
   * @param db - The database.
   */
  private constructor(private readonly db: IDBPDatabase<Schema>) {}

  /**
   * Opens the database, creating it on first use.
   * @param name - The database name.
   * @returns The opened storage.
   */
  static async open(name = "floatnote"): Promise<Storage> {
    const db = await openDB<Schema>(name, 1, {
      upgrade(created) {
        created.createObjectStore("updates", { autoIncrement: true }).createIndex("doc", "doc");
        created.createObjectStore("assets");
        created.createObjectStore("texts");
      },
    });
    return new Storage(db);
  }

  /**
   * Reads every stored change of a document.
   * @param doc - The document's name.
   * @returns The changes, oldest first, with their keys.
   */
  async loadUpdates(doc: string): Promise<{ keys: number[]; updates: Uint8Array[] }> {
    const index = this.db.transaction("updates").store.index("doc");
    const [keys, values] = await Promise.all([index.getAllKeys(doc), index.getAll(doc)]);
    return { keys, updates: values.map((v) => v.data) };
  }

  /**
   * Stores one change to a document.
   * @param doc - The document's name.
   * @param data - The change.
   */
  async appendUpdate(doc: string, data: Uint8Array): Promise<void> {
    await this.db.add("updates", { doc, data });
  }

  /**
   * Replaces old changes with a single one that says the same.
   * @param doc - The document's name.
   * @param keys - The changes to replace. Others, such as newer ones, are kept.
   * @param merged - What to store instead.
   */
  async compact(doc: string, keys: number[], merged: Uint8Array): Promise<void> {
    // One transaction, so that a crash leaves either the old changes or the merged one.
    const tx = this.db.transaction("updates", "readwrite");
    await Promise.all([...keys.map((key) => tx.store.delete(key)), tx.store.add({ doc, data: merged }), tx.done]);
  }

  /**
   * Deletes a page's contents and search text for good.
   * @param doc - The document's name.
   * @param pageId - The page.
   */
  async deletePage(doc: string, pageId: string): Promise<void> {
    const tx = this.db.transaction(["updates", "texts"], "readwrite");
    const keys = await tx.objectStore("updates").index("doc").getAllKeys(doc);
    await Promise.all([
      ...keys.map((key) => tx.objectStore("updates").delete(key)),
      tx.objectStore("texts").delete(pageId),
      tx.done,
    ]);
  }

  /**
   * Stores an image.
   * @param hash - The hash of its contents.
   * @param asset - The image.
   */
  async putAsset(hash: string, asset: Asset): Promise<void> {
    await this.db.put("assets", asset, hash);
  }

  /**
   * Reads an image.
   * @param hash - The hash of its contents.
   * @returns The image, or undefined when it is not on this device.
   */
  getAsset(hash: string): Promise<Asset | undefined> {
    return this.db.get("assets", hash);
  }

  /**
   * Stores a page's plain text for search.
   * @param pageId - The page.
   * @param text - Its text.
   */
  async putText(pageId: string, text: string): Promise<void> {
    await this.db.put("texts", text, pageId);
  }

  /**
   * Reads the plain text of every page.
   * @returns The texts by page id.
   */
  async loadTexts(): Promise<Map<string, string>> {
    const tx = this.db.transaction("texts");
    const [keys, values] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()]);
    return new Map(keys.map((key, i) => [key, values[i]!]));
  }

  /** Closes the database. */
  close(): void {
    this.db.close();
  }
}
