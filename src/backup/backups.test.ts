import "fake-indexeddb/auto";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateJSON } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { encodeStroke, strokesOf } from "../drawing/strokes";
import { pageExtensions } from "../editor/extensions";
import { pageSchema } from "../editor/page-text";
import { buildSectionTree, pagesOf } from "../model/library";
import { Assets } from "../store/assets";
import { Notes } from "../store/notes";
import { Storage } from "../store/storage";
import { fileName, listNotebooks } from "./archive";
import { backupName, Backups, backupTime, outdated } from "./backups";
import type { BackupFolder } from "./folder";

let count = 0;
let storage: Storage;
let notes: Notes;
let assets: Assets;
let files: Map<string, Uint8Array>;
let backups: Backups;
let folder: BackupFolder;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 17, 5, 9) });
  storage = await Storage.open(`backup-${count++}`);
  notes = await Notes.open(storage);
  assets = new Assets(storage);
  files = new Map();
  let path: string | null = null;
  const names = (kind: string) => [...files.keys()].filter((k) => k.startsWith(kind)).map((k) => k.slice(kind.length + 1));
  folder = {
    path: async () => path,
    choose: async () => (path = "/backups"),
    forget: async () => void (path = null),
    list: async () => ({ backups: names("backup"), images: names("image") }),
    write: async (kind, name, data) => void files.set(`${kind}/${name}`, data),
    read: async (kind, name) => files.get(`${kind}/${name}`)!,
    delete: async (name) => void files.delete(`backup/${name}`),
  };
  backups = new Backups(folder, notes, assets);
});
afterEach(() => vi.useRealTimers());

/** Writes a page from HTML. */
const write = async (pageId: string, html: string) => {
  const page = await notes.openPage(pageId);
  prosemirrorJSONToYXmlFragment(pageSchema, generateJSON(html, pageExtensions()), page.doc.getXmlFragment("content"));
  await page.flush();
  page.close();
};
const zipNames = () => [...files.keys()].filter((n) => n.startsWith("backup/")).map((n) => n.slice(7));

it("restores a notebook that was deleted for good, with its structure, contents and pictures", async () => {
  const { notebookId, sectionId, pageId } = notes.createNotebook();
  notes.rename("notebook", notebookId, "Uni");
  notes.rename("page", pageId, "Week 1: Fourier?");
  const sub = notes.createSection(notebookId, sectionId);
  notes.rename("page", notes.createPage(sub), "Inner");
  const image = await assets.save(new Blob(["<svg/>"], { type: "image/svg+xml" }));
  await write(
    pageId,
    `<h2>Head</h2><p>Some <strong>bold</strong> <span data-type="inline-math" data-latex="x^2"></span></p><img src="${image}">`,
  );
  await notes.flush();
  await backups.choose();
  expect(backups.getSnapshot()).toMatchObject({ folder: "/backups", error: null, busy: false });
  const [name] = backups.getSnapshot().backups;
  expect(name).toBe("FloatNote 2026-12-31 17.05.09.zip");

  // The readable copy.
  const zip = files.get(`backup/${name}`)!;
  const page = strFromU8(unzipSync(zip)["01 Uni/01 New section/01 Week 1 Fourier.md"]!);
  expect(page).toContain("# Week 1: Fourier?");
  expect(page).toContain("**bold** $x^2$");
  expect(page).toContain(`](../../../images/${image.slice(6)}.svg)`);

  // Another device, which never had any of this.
  await notes.purge("notebook", notebookId);
  storage = await Storage.open(`backup-${count++}`);
  notes = await Notes.open(storage);
  backups = new Backups(folder, notes, new Assets(storage));
  const data = await backups.read(name!);
  const [saved] = listNotebooks(data);
  const restored = await backups.restore(name!, data, saved!);
  expect(restored.missing).toBe(0);
  const { library } = notes.getSnapshot();
  expect(library.notebooks[0]!.title).toMatch(/^Uni \(.*2026.*\)$/);
  const [section] = buildSectionTree(library, restored.notebookId);
  expect(pagesOf(library, section!.children[0]!.section.id).map((p) => p.title)).toEqual(["Inner"]);
  const copy = section!.pages[0]!;
  expect(copy.title).toBe("Week 1: Fourier?");
  expect((await notes.readPage(copy.id)).getXmlFragment("content").toString()).toContain('latex="x^2"');
  expect(notes.pageTexts().get(copy.id)).toContain("Some bold x^2");
  expect((await storage.getAsset(image.slice(6)))?.type).toBe("image/svg+xml");
});

it("saves drawings as pictures, and restores them to draw on", async () => {
  const { notebookId, pageId } = notes.createNotebook();
  const id = crypto.randomUUID();
  await write(pageId, `<p>Look:</p><div data-drawing="${id}"></div>`);
  const page = await notes.openPage(pageId);
  strokesOf(page.doc, id).push([encodeStroke({ tool: "pen", color: "ink", size: 4, points: [[1, 2, 0.5], [30, 40, 1]] })]);
  await page.flush();
  page.close();
  await backups.choose();
  const [name] = backups.getSnapshot().backups;
  const zip = files.get(`backup/${name}`)!;
  const content = unzipSync(zip);
  const text = strFromU8(content["01 New notebook/01 New section/01 Untitled.md"]!);
  expect(text).toContain(`![Drawing](${id}.svg)`);
  expect(strFromU8(content[`01 New notebook/01 New section/${id}.svg`]!)).toContain("<path d=\"M");

  await notes.purge("notebook", notebookId);
  await backups.restore(name!, zip, listNotebooks(zip)[0]!);
  const restored = await notes.openPage(notes.getSnapshot().library.pages[0]!.id);
  expect(strokesOf(restored.doc, id)).toHaveLength(1);
  restored.close();
});

it("makes one backup a day by itself", async () => {
  notes.createNotebook();
  await backups.backUpDaily();
  expect(files.size).toBe(0);
  await backups.choose();
  await backups.backUpDaily();
  expect(zipNames()).toHaveLength(1);
  vi.setSystemTime(new Date(2027, 0, 1, 0, 30));
  await backups.backUpDaily();
  await backups.backUpDaily();
  expect(backups.getSnapshot().backups).toEqual(["FloatNote 2027-01-01 00.30.00.zip", "FloatNote 2026-12-31 17.05.09.zip"]);
});

it("does not replace good backups when all notes are gone", async () => {
  await backups.choose();
  expect(zipNames()).toEqual([]);
  expect(backups.getSnapshot().error).toBeNull();
});

it("tells the user when the folder cannot be used, and recovers", async () => {
  notes.createNotebook();
  await backups.choose();
  const list = folder.list;
  folder.list = () => Promise.reject("The backup folder cannot be found.");
  vi.spyOn(console, "error").mockImplementation(() => {});
  await backups.backUpNow();
  expect(backups.getSnapshot()).toMatchObject({ error: "The backup folder cannot be found.", busy: false });
  folder.list = list;
  await backups.backUpNow();
  expect(backups.getSnapshot().error).toBeNull();
});

it("stores a picture once for all backups", async () => {
  const { pageId } = notes.createNotebook();
  await write(pageId, `<img src="${await assets.save(new Blob(["x"], { type: "image/png" }))}">`);
  const spy = vi.spyOn(folder, "write");
  await backups.choose();
  vi.setSystemTime(new Date(2027, 0, 1));
  await backups.backUpDaily();
  expect(spy.mock.calls.map(([kind]) => kind)).toEqual(["image", "backup", "backup"]);
});

it("keeps every backup of the last 30 days, and the first of each month", () => {
  const now = new Date(2026, 11, 31, 12);
  const names = Array.from({ length: 100 }, (_, i) => backupName(new Date(2026, 11, 31 - i, 9)));
  const old = new Set(outdated(names, now));
  const kept = names.filter((n) => !old.has(n)).map((n) => n.slice(10, 20));
  expect(kept.slice(0, 31)).toEqual(names.slice(0, 31).map((n) => n.slice(10, 20)));
  expect(kept.slice(31)).toEqual(["2026-11-01", "2026-10-01", "2026-09-23"]);
  expect(backupTime(backupName(now))).toEqual(now);
});

it("makes file names that every system accepts", () => {
  expect(fileName(0, 'a/b\\c: "d"? ')).toBe("01 a b c d");
  expect(fileName(9, "...")).toBe("10 Untitled");
  expect(fileName(1, "Größe π 日本")).toBe("02 Größe π 日本");
  expect(fileName(0, "x".repeat(300))).toHaveLength(63);
});
