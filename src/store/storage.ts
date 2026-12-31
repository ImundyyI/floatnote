/**
 * @file The on-device database, in IndexedDB. It holds:
 * - `updates`: Yjs changes, for the library and for each page's contents
 * - `assets`: images, under the hash of their contents
 * - `texts`: each page's plain text, only used for search and rebuilt when a page is edited
 * - `outbox` and `assetOutbox`: what the sync server does not have yet, empty while sync is off
 * - `wanted`: images that other devices have and this one has not fetched yet
 * - `meta`: the connection to the sync server
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import * as Y from "yjs";
import { ASSET_PREFIX, type Change } from "../sync/protocol";

/** An image as stored. */
export interface Asset {
  type: string;
  data: ArrayBuffer;
}

/** How to reach the sync server. */
export interface Connection {
  /** The server's address, without a slash at the end. */
  url: string;
  /** The key that all of the user's devices share. */
  key: string;
  /** This device's id. */
  device: string;
}

/** Changes waiting to be sent. */
export interface Outgoing {
  /** Their keys in the outbox. */
  keys: number[];
  changes: Change[];
}

/** The database layout. */
interface Schema extends DBSchema {
  updates: { key: number; value: { doc: string; data: Uint8Array }; indexes: { doc: string } };
  assets: { key: string; value: Asset };
  texts: { key: string; value: string };
  outbox: { key: number; value: Change; indexes: { doc: string } };
  assetOutbox: { key: string; value: true };
  wanted: { key: string; value: true };
  meta: { key: "connection" | "cursor" | "key"; value: Connection | number | string };
}

/** Name prefix of the documents that hold a page's contents. The page's id follows. */
export const PAGE_PREFIX = "page:";

/** Changes sent together stay below this many bytes, unless a single one is larger. */
const BATCH_SIZE = 2 * 1024 * 1024;

/** Reads and writes the database. */
export class Storage {
  /** Called with every change that came from another device, once it is stored. */
  readonly remoteListeners = new Set<(change: Change) => void>();
  /** Called when there is something new to send. */
  onOutgoing: () => void = () => {};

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
    const db = await openDB<Schema>(name, 2, {
      upgrade(created, from) {
        if (from < 1) {
          created.createObjectStore("updates", { autoIncrement: true }).createIndex("doc", "doc");
          created.createObjectStore("assets");
          created.createObjectStore("texts");
        }
        // Added with sync.
        created.createObjectStore("outbox", { autoIncrement: true }).createIndex("doc", "doc");
        created.createObjectStore("assetOutbox");
        created.createObjectStore("wanted");
        created.createObjectStore("meta");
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
    // One transaction, so that a change is never saved without also being sent.
    const tx = this.db.transaction(["updates", "outbox", "meta"], "readwrite");
    const connected = await tx.objectStore("meta").get("connection");
    if (connected) void tx.objectStore("outbox").add({ doc, data });
    void tx.objectStore("updates").add({ doc, data });
    await tx.done;
    if (connected) this.onOutgoing();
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
   * Deletes a page's contents and search text for good, on every device.
   * @param doc - The document's name.
   * @param pageId - The page.
   */
  async deletePage(doc: string, pageId: string): Promise<void> {
    const tx = this.db.transaction(["updates", "texts", "outbox", "meta"], "readwrite");
    const keys = await tx.objectStore("updates").index("doc").getAllKeys(doc);
    const connected = await tx.objectStore("meta").get("connection");
    if (connected) void tx.objectStore("outbox").add({ doc, data: new Uint8Array() });
    await Promise.all([
      ...keys.map((key) => tx.objectStore("updates").delete(key)),
      tx.objectStore("texts").delete(pageId),
      tx.done,
    ]);
    if (connected) this.onOutgoing();
  }

  /**
   * Stores an image that was added on this device.
   * @param hash - The hash of its contents.
   * @param asset - The image.
   */
  async putAsset(hash: string, asset: Asset): Promise<void> {
    const tx = this.db.transaction(["assets", "assetOutbox", "meta"], "readwrite");
    const known = await tx.objectStore("assets").getKey(hash);
    const connected = !known && (await tx.objectStore("meta").get("connection"));
    if (connected) void tx.objectStore("assetOutbox").put(true, hash);
    void tx.objectStore("assets").put(asset, hash);
    await tx.done;
    if (connected) this.onOutgoing();
  }

  /**
   * Stores an image that came from the sync server.
   * @param hash - The hash of its contents.
   * @param asset - The image, or null when it could not be fetched and should not be tried again.
   */
  async receiveAsset(hash: string, asset: Asset | null): Promise<void> {
    const tx = this.db.transaction(["assets", "wanted"], "readwrite");
    if (asset) void tx.objectStore("assets").put(asset, hash);
    void tx.objectStore("wanted").delete(hash);
    await tx.done;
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

  /**
   * Reads the connection to the sync server.
   * @returns The connection, or null when sync is off.
   */
  async connection(): Promise<Connection | null> {
    return ((await this.db.get("meta", "connection")) as Connection | undefined) ?? null;
  }

  /**
   * Gives the key this device uses when it is the first to connect to a server. It is stored
   * before it is used: a server that accepted a key which then got lost would be locked for good.
   * @returns The key, the same one every time.
   */
  async ownKey(): Promise<string> {
    const stored = (await this.db.get("meta", "key")) as string | undefined;
    if (stored) return stored;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await this.db.put("meta", key, "key");
    return key;
  }

  /**
   * Turns sync on. Everything on this device is marked to be sent, and everything on the server
   * will be fetched, so both sides end up with all notes.
   * @param connection - The server to use.
   */
  async connect(connection: Connection): Promise<void> {
    const tx = this.db.transaction(["updates", "assets", "outbox", "assetOutbox", "wanted", "meta"], "readwrite");
    const outbox = tx.objectStore("outbox");
    await Promise.all([outbox.clear(), tx.objectStore("assetOutbox").clear(), tx.objectStore("wanted").clear()]);
    // The index goes through the changes document by document.
    let current = null as { doc: string; updates: Uint8Array[] } | null;
    for (let row = await tx.objectStore("updates").index("doc").openCursor(); row; row = await row.continue()) {
      const { doc, data } = row.value;
      if (current && current.doc !== doc) void outbox.add({ doc: current.doc, data: Y.mergeUpdates(current.updates) });
      if (current?.doc !== doc) current = { doc, updates: [] };
      current.updates.push(data);
    }
    if (current) void outbox.add({ doc: current.doc, data: Y.mergeUpdates(current.updates) });
    for (const hash of await tx.objectStore("assets").getAllKeys()) void tx.objectStore("assetOutbox").put(true, hash);
    void tx.objectStore("meta").put(0, "cursor");
    void tx.objectStore("meta").put(connection, "connection");
    await tx.done;
  }

  /**
   * Lists the pages that have a plain text.
   * @returns Their ids.
   */
  async textKeys(): Promise<Set<string>> {
    return new Set(await this.db.getAllKeys("texts"));
  }

  /** Turns sync off. The notes stay on this device and on the server. */
  async disconnect(): Promise<void> {
    const tx = this.db.transaction(["outbox", "assetOutbox", "wanted", "meta"], "readwrite");
    void tx.objectStore("outbox").clear();
    void tx.objectStore("assetOutbox").clear();
    void tx.objectStore("wanted").clear();
    void tx.objectStore("meta").delete("connection");
    await tx.done;
  }

  /**
   * Reads what should be sent next, with each document's changes merged into one.
   * @returns The changes, and the log position this device has.
   */
  async outgoing(): Promise<Outgoing & { cursor: number }> {
    const tx = this.db.transaction(["outbox", "meta"]);
    const cursor = ((await tx.objectStore("meta").get("cursor")) as number | undefined) ?? 0;
    const keys: number[] = [];
    const byDoc = new Map<string, Uint8Array[]>();
    let size = 0;
    for (let row = await tx.objectStore("outbox").openCursor(); row; row = await row.continue()) {
      const { doc, data } = row.value;
      size += data.length;
      if (keys.length && size > BATCH_SIZE) break;
      keys.push(row.key);
      byDoc.set(doc, [...(byDoc.get(doc) ?? []), data]);
    }
    const changes = [...byDoc].map(([doc, list]) => ({
      doc,
      // An empty change means that the document was deleted, whatever else happened to it.
      data: list.some((data) => data.length === 0) ? new Uint8Array() : Y.mergeUpdates(list),
    }));
    return { keys, changes, cursor };
  }

  /**
   * Stores the result of one exchange with the sync server.
   * @param sent - Keys of the changes the server now has.
   * @param changes - Changes from other devices.
   * @param cursor - The log position this device now has.
   */
  async receive(sent: number[], changes: Change[], cursor: number): Promise<void> {
    // All or nothing: after a crash the same exchange is simply repeated, which does no harm.
    const tx = this.db.transaction(["updates", "texts", "assets", "outbox", "wanted", "meta"], "readwrite");
    const updates = tx.objectStore("updates");
    const outbox = tx.objectStore("outbox");
    const kept: Change[] = [];
    for (const change of changes) {
      const { doc, data } = change;
      if (doc.startsWith(ASSET_PREFIX)) {
        const hash = doc.slice(ASSET_PREFIX.length);
        if (!(await tx.objectStore("assets").getKey(hash))) void tx.objectStore("wanted").put(true, hash);
        continue;
      }
      // Deleted here, which the other device did not know yet. Its edit must not bring the contents back.
      if ((await outbox.index("doc").getAll(doc)).some((waiting) => waiting.data.length === 0)) continue;
      kept.push(change);
      if (data.length === 0) for (const key of await updates.index("doc").getAllKeys(doc)) void updates.delete(key);
      else void updates.add({ doc, data });
      // Out of date now. `Notes.indexTexts` makes a new one.
      if (doc.startsWith(PAGE_PREFIX)) void tx.objectStore("texts").delete(doc.slice(PAGE_PREFIX.length));
    }
    for (const key of sent) void outbox.delete(key);
    void tx.objectStore("meta").put(cursor, "cursor");
    await tx.done;
    for (const change of kept) this.remoteListeners.forEach((listener) => listener(change));
  }

  /**
   * Lists images the sync server does not have yet.
   * @returns Their hashes.
   */
  outgoingAssets(): Promise<string[]> {
    return this.db.getAllKeys("assetOutbox");
  }

  /**
   * Notes that the sync server has an image, and tells the other devices about it.
   * @param hash - The hash of its contents.
   * @param announce - Whether to tell them. Not for images the server refused.
   */
  async assetSent(hash: string, announce: boolean): Promise<void> {
    const tx = this.db.transaction(["assetOutbox", "outbox"], "readwrite");
    void tx.objectStore("assetOutbox").delete(hash);
    // The contents do not matter, but an empty change would mean a deletion.
    if (announce) void tx.objectStore("outbox").add({ doc: ASSET_PREFIX + hash, data: new Uint8Array([1]) });
    await tx.done;
  }

  /**
   * Lists images that other devices have and this one does not.
   * @returns Their hashes.
   */
  wantedAssets(): Promise<string[]> {
    return this.db.getAllKeys("wanted");
  }

  /** Closes the database. */
  close(): void {
    this.db.close();
  }
}
