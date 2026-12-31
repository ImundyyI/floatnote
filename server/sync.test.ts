/** Runs the real server in Cloudflare's local runtime, with real devices that only lack a screen. */
import "fake-indexeddb/auto";
import { mkdirSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { unstable_startWorker } from "wrangler";
import * as Y from "yjs";
import { listTrash } from "../src/model/library";
import { Assets } from "../src/store/assets";
import { Notes } from "../src/store/notes";
import { Storage } from "../src/store/storage";
import { Sync } from "../src/sync/sync";

type Worker = Awaited<ReturnType<typeof unstable_startWorker>>;
let worker: Worker;
let url: string;
let count = 0;
let devices: Device[] = [];

/** One of the user's devices. */
class Device {
  constructor(
    readonly storage: Storage,
    readonly notes: Notes,
    readonly assets: Assets,
    readonly sync: Sync,
  ) {
    devices.push(this);
  }
  get library() {
    return this.notes.getSnapshot().library;
  }
  /** Adds text to a page, as the editor would. */
  async write(pageId: string, text: string) {
    const page = await this.notes.openPage(pageId);
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(text)]);
    page.doc.getXmlFragment("content").push([paragraph]);
    await page.flush();
    page.close();
  }
  async read(pageId: string) {
    const page = await this.notes.openPage(pageId);
    const text = page.doc.getXmlFragment("content").toString().replaceAll(/<\/?paragraph>/g, "|");
    page.close();
    return text;
  }
}

/** A device with its own database. Edits are only sent when a test says so, unless a delay is given. */
const device = async (sendDelay = 1e6, fetchImages = true) => {
  const storage = await Storage.open(`device-${count++}`);
  const notes = await Notes.open(storage);
  const assets = new Assets(storage);
  const sync = new Sync(storage, { fetchImages, sendDelay, onReceived: () => notes.indexTexts() });
  assets.fetchMissing = sync.fetchMissing;
  return new Device(storage, notes, assets, sync);
};
const wrongKey = "0".repeat(64);

beforeAll(() => {
  // Where the web version goes. The server does not start without it.
  mkdirSync("dist", { recursive: true });
  URL.createObjectURL = () => "blob:test";
});
beforeEach(async () => {
  worker = await unstable_startWorker({
    config: "server/wrangler.jsonc",
    // Not "localhost", which is an IPv6 address on some machines and an IPv4 one on others.
    dev: { server: { hostname: "127.0.0.1", port: 0 }, inspector: false, persist: false, watch: false, logLevel: "error" },
  });
  url = (await worker.url).origin;
});
afterEach(async () => {
  devices.forEach((d) => d.sync.stop());
  devices = [];
  await worker.dispose();
});
afterAll(() => vi.unstubAllGlobals());

describe("sync", () => {
  it("brings notes from before connecting to both devices", async () => {
    const [a, b] = [await device(), await device()];
    const first = a.notes.createNotebook();
    a.notes.rename("notebook", first.notebookId, "Uni");
    await a.write(first.pageId, "from a");
    const second = b.notes.createNotebook();
    await b.write(second.pageId, "from b");
    await a.notes.flush();
    await b.notes.flush();

    await a.sync.connect(url);
    expect(a.sync.getSnapshot()).toMatchObject({ status: "synced", message: null });
    await b.sync.connect(a.sync.code()!);
    await a.sync.syncNow();
    for (const d of [a, b]) {
      expect(d.library.notebooks.map((n) => n.title).sort()).toEqual(["New notebook", "Uni"]);
      expect(await d.read(first.pageId)).toBe("|from a|");
      expect(await d.read(second.pageId)).toBe("|from b|");
      // Search finds pages that were never opened here.
      expect(d.notes.pageTexts().get(first.pageId)).toBe("from a");
    }
  });

  it("merges edits both devices made to the same page while offline", async () => {
    const [a, b] = [await device(), await device()];
    const { pageId, sectionId } = a.notes.createNotebook();
    await a.write(pageId, "start");
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);

    await a.write(pageId, "a1");
    a.notes.rename("page", pageId, "Title");
    await b.write(pageId, "b1");
    b.notes.rename("section", sectionId, "Section");
    await b.write(pageId, "b2");
    await Promise.all([a.notes.flush(), b.notes.flush()]);
    for (const d of [a, b, a]) await d.sync.syncNow();

    const text = await a.read(pageId);
    for (const part of ["start", "a1", "b1", "b2"]) expect(text.split(`|${part}|`)).toHaveLength(2);
    expect(await b.read(pageId)).toBe(text);
    expect(b.library).toEqual(a.library);
    expect(a.library.pages[0]!.title).toBe("Title");
    expect(a.library.sections[0]!.title).toBe("Section");
  });

  it("shows edits on the other device by itself, also in an open page", async () => {
    const [a, b] = [await device(20), await device(20)];
    const { pageId } = a.notes.createNotebook();
    await a.notes.flush();
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);
    const open = await b.notes.openPage(pageId);
    // Until the live connections are up.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await a.write(pageId, "live");
    await vi.waitFor(() => expect(open.doc.getXmlFragment("content").toString()).toContain("live"), 3000);
    open.close();
    expect(await b.read(pageId)).toBe("|live|");
  });

  it("does not store a device's own edits a second time", async () => {
    const a = await device();
    const { pageId } = a.notes.createNotebook();
    await a.write(pageId, "x");
    await a.sync.connect(url);
    await a.sync.syncNow();
    expect((await a.storage.loadUpdates(`page:${pageId}`)).keys).toHaveLength(1);
  });

  it("stays complete when the server merges many small edits", async () => {
    const [a, b] = [await device(), await device()];
    const { pageId } = a.notes.createNotebook();
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);
    for (let i = 0; i < 150; i++) {
      await a.write(pageId, `${i}`);
      await a.sync.syncNow();
      // Falls behind by different amounts.
      if (i % 40 === 0) await b.sync.syncNow();
    }
    const c = await device();
    await c.sync.connect(a.sync.code()!);
    await b.sync.syncNow();
    const text = await a.read(pageId);
    expect(text).toContain("|149|");
    expect(await b.read(pageId)).toBe(text);
    expect(await c.read(pageId)).toBe(text);
    // The server did merge them.
    expect((await c.storage.loadUpdates(`page:${pageId}`)).keys.length).toBeLessThan(64);
  });

  it("deletes a page's contents everywhere, even after offline edits to it", async () => {
    const [a, b] = [await device(), await device()];
    const { pageId } = a.notes.createNotebook();
    await a.write(pageId, "secret");
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);
    a.notes.trash("page", pageId);
    await b.write(pageId, "late edit");
    await a.notes.purge("page", pageId);
    for (const d of [a, b, a]) await d.sync.syncNow();
    const c = await device();
    await c.sync.connect(a.sync.code()!);
    for (const d of [a, b, c]) {
      expect(d.notes.getSnapshot().raw.pages).toEqual([]);
      expect(listTrash(d.notes.getSnapshot().raw)).toEqual([]);
      expect((await d.storage.loadUpdates(`page:${pageId}`)).keys).toEqual([]);
    }
  });

  it("deletes a page's contents also when an edit to it arrives at that moment", async () => {
    const [a, b] = [await device(), await device()];
    const { pageId } = a.notes.createNotebook();
    await a.write(pageId, "secret");
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);
    // Offline, so that the server gets the edit first and the deletion after it.
    const online = globalThis.fetch;
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    await a.notes.purge("page", pageId);
    vi.stubGlobal("fetch", online);
    await b.write(pageId, "late edit");
    await b.sync.syncNow();
    for (const d of [a, b]) await d.sync.syncNow();
    for (const d of [a, b]) expect((await d.storage.loadUpdates(`page:${pageId}`)).keys).toEqual([]);
  });

  it("sends images, including ones larger than a database value", async () => {
    const [a, b, phone] = [await device(), await device(), await device(1e6, false)];
    const data = new Uint8Array(3_500_000).map((_, i) => i * 7);
    const before = await a.assets.save(new Blob([data], { type: "image/png" }));
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);
    await phone.sync.connect(a.sync.code()!);
    const later = await a.assets.save(new Blob(["<svg/>"], { type: "image/svg+xml" }));
    await a.sync.syncNow();
    await b.sync.syncNow();
    const stored = (await b.storage.getAsset(before.slice(6)))!;
    expect(stored.type).toBe("image/png");
    expect(Buffer.from(stored.data).equals(Buffer.from(data))).toBe(true);
    expect((await b.storage.getAsset(later.slice(6)))?.type).toBe("image/svg+xml");
    // The phone fetches an image when a page shows it.
    expect(await phone.storage.getAsset(before.slice(6))).toBeUndefined();
    expect(await phone.assets.url(before)).toBe("blob:test");
    expect(await phone.storage.getAsset(before.slice(6))).toBeDefined();
  });

  it("fetches a large set of notes in several parts", async () => {
    const [a, b] = [await device(), await device()];
    const text = "lorem ipsum ".repeat(120_000);
    const pages = Array.from({ length: 8 }, (_, i) => {
      const doc = new Y.Doc();
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [new Y.XmlText(`${i} ${text}`)]);
      doc.getXmlFragment("content").push([paragraph]);
      return { title: `${i}`, level: 0, content: Y.encodeStateAsUpdate(doc), text: "" };
    });
    await a.notes.addNotebook("Big", [{ title: "S", pages, children: [] }]);
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);
    expect(b.library.pages).toHaveLength(8);
    for (const page of b.library.pages) expect(await b.read(page.id)).toBe(`|${page.title} ${text}|`);
  });

  it("keeps edits while the server cannot be reached, and sends them later", async () => {
    const [a, b] = [await device(), await device()];
    const { pageId } = a.notes.createNotebook();
    await a.sync.connect(url);
    await b.sync.connect(a.sync.code()!);
    const online = globalThis.fetch;
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    await a.write(pageId, "on the train");
    await a.sync.syncNow();
    expect(a.sync.getSnapshot().status).toBe("offline");
    vi.stubGlobal("fetch", online);
    await a.sync.syncNow();
    await b.sync.syncNow();
    expect(await b.read(pageId)).toBe("|on the train|");
  });

  it("sends an exchange again when the answer got lost", async () => {
    const [a, b] = [await device(), await device()];
    const { pageId } = a.notes.createNotebook();
    await a.sync.connect(url);
    const online = globalThis.fetch;
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      await online(...args);
      throw new TypeError("connection lost");
    });
    await a.write(pageId, "once");
    await a.sync.syncNow();
    vi.stubGlobal("fetch", online);
    await a.sync.syncNow();
    await b.sync.connect(a.sync.code()!);
    expect(await b.read(pageId)).toBe("|once|");
    expect(await a.read(pageId)).toBe("|once|");
  });

  it("continues after a restart", async () => {
    const [a, b] = [await device(), await device()];
    const { pageId } = a.notes.createNotebook();
    await a.sync.connect(url);
    await a.write(pageId, "unsent");
    a.sync.stop();
    const restarted = new Sync(a.storage, { fetchImages: true });
    await restarted.start();
    expect(restarted.getSnapshot().status).toBe("synced");
    await b.sync.connect(restarted.code()!);
    restarted.stop();
    expect(await b.read(pageId)).toBe("|unsent|");
  });

  it("only lets in devices with the first device's key", async () => {
    const [a, stranger] = [await device(), await device()];
    for (const path of ["/sync", `/assets/${wrongKey}`, "/live", "/"]) {
      const response = await fetch(url + path, { headers: { Authorization: `Bearer ${wrongKey}` } });
      expect(response.status, path).toBe(path === "/" ? 200 : 401);
    }
    await a.sync.connect(url);
    await expect(stranger.sync.connect(url)).rejects.toThrow("already belongs to other devices");
    await expect(stranger.sync.connect(`${url}/#${wrongKey}`)).rejects.toThrow("does not accept this sync code");
    expect((await fetch(`${url}/sync`, { method: "POST" })).status).toBe(401);
    expect(stranger.sync.getSnapshot().status).toBe("off");
    // The first device can leave and come back with only the address.
    await a.sync.disconnect();
    await a.sync.connect(url);
    expect(a.sync.getSnapshot().status).toBe("synced");
  });

  it("refuses a damaged image", async () => {
    const a = await device();
    await a.sync.connect(url);
    const response = await fetch(`${url}/assets/${wrongKey}`, {
      method: "PUT",
      body: "cut off",
      headers: { Authorization: `Bearer ${a.sync.code()!.split("#")[1]}` },
    });
    expect(response.status).toBe(400);
  });
});
