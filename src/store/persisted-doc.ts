/** @file Keeps a Yjs document saved on the device while it is open. */
import * as Y from "yjs";
import type { Change } from "../sync/protocol";
import type { Storage } from "./storage";

/** Marks changes that came from the database, so that they are not saved a second time. */
const FROM_STORAGE = Symbol("storage");
/** A document stored as more changes than this is compacted the next time it opens. */
const COMPACT_ABOVE = 100;

/** An open document whose every change is saved as it happens. */
export class PersistedDoc {
  readonly doc = new Y.Doc();
  private pending: Promise<unknown> = Promise.resolve();

  /**
   * Prepares an empty document. Use {@link PersistedDoc.open}.
   * @param storage - The database.
   * @param name - The document's name.
   * @param onError - Called when a change could not be saved.
   */
  private constructor(
    private readonly storage: Storage,
    private readonly name: string,
    private readonly onError: (error: unknown) => void,
  ) {
    // Listens before loading, so that nothing from another device falls in between.
    storage.remoteListeners.add(this.receive);
  }

  /**
   * Opens a document and loads what is stored of it.
   * @param storage - The database.
   * @param name - The document's name.
   * @param onError - Called when a change could not be saved.
   * @returns The loaded document.
   */
  static async open(storage: Storage, name: string, onError: (error: unknown) => void): Promise<PersistedDoc> {
    const opened = new PersistedDoc(storage, name, onError);
    const { keys, updates } = await storage.loadUpdates(name).catch((error: unknown) => {
      opened.close();
      throw error;
    });
    opened.doc.transact(() => updates.forEach((u) => Y.applyUpdate(opened.doc, u)), FROM_STORAGE);
    if (keys.length > COMPACT_ABOVE) {
      // Only an optimisation, so a failure is not worth telling the user about.
      await storage.compact(name, keys, Y.encodeStateAsUpdate(opened.doc)).catch(console.warn);
    }
    opened.doc.on("update", opened.save);
    return opened;
  }

  /**
   * Saves a change as soon as it is made.
   * @param update - The change.
   * @param origin - Where the change came from.
   */
  private readonly save = (update: Uint8Array, origin: unknown): void => {
    if (origin === FROM_STORAGE) return;
    const write = this.storage.appendUpdate(this.name, update).catch(this.onError);
    this.pending = Promise.all([this.pending, write]);
  };

  /**
   * Shows a change from another device, which is already stored.
   * @param change - The change.
   */
  private readonly receive = (change: Change): void => {
    if (change.doc === this.name && change.data.length) Y.applyUpdate(this.doc, change.data, FROM_STORAGE);
  };

  /**
   * Waits until every change so far has been written.
   * @returns A promise that settles when that is done.
   */
  async flush(): Promise<void> {
    await this.pending;
  }

  /** Closes the document. Changes already made are still written. */
  close(): void {
    this.storage.remoteListeners.delete(this.receive);
    this.doc.off("update", this.save);
    this.doc.destroy();
  }
}
