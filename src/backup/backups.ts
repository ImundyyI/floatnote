/** @file Makes a backup every day, and brings notebooks back from one. */
import type { Assets } from "../store/assets";
import type { Notes } from "../store/notes";
import { imageType, packNotes, unpackNotebook, type SavedNotebook } from "./archive";
import type { BackupFolder } from "./folder";

/** How often to see whether a new day has begun. */
const CHECK_INTERVAL = 60 * 60_000;
/** Every daily backup is kept for this many days. After that, one per month is. */
const KEEP_DAILY = 30;

/** What the interface shows about backups. */
export interface BackupState {
  /** The folder, or null when backups are off. */
  folder: string | null;
  busy: boolean;
  /** What went wrong the last time. */
  error: string | null;
  /** The names of all backups, newest first. */
  backups: string[];
}

/**
 * Names a backup after a time, in the user's time zone.
 * @param time - The time.
 * @returns The file name.
 */
export function backupName(time: Date): string {
  /**
   * Writes a number with two digits.
   * @param value - The number.
   * @returns The digits.
   */
  const two = (value: number) => String(value).padStart(2, "0");
  const day = `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;
  return `FloatNote ${day} ${two(time.getHours())}.${two(time.getMinutes())}.${two(time.getSeconds())}.zip`;
}

/**
 * Tells when a backup was made.
 * @param name - Its file name.
 * @returns The time.
 */
export function backupTime(name: string): Date {
  const [year, month, day, hour, minute, second] = name.match(/\d+/g)!.map(Number);
  return new Date(year!, month! - 1, day, hour, minute, second);
}

/**
 * Decides which backups are no longer needed.
 * @param names - The names of all backups.
 * @param now - The current time.
 * @returns The names of those to delete.
 */
export function outdated(names: string[], now: Date): string[] {
  const limit = new Date(now.getFullYear(), now.getMonth(), now.getDate() - KEEP_DAILY);
  const months = new Set<string>();
  return [...names].sort().filter((name) => {
    if (backupTime(name) >= limit) return false;
    // The first one of each month stays for good.
    const month = name.slice(0, "FloatNote 2026-12".length);
    if (!months.has(month)) {
      months.add(month);
      return false;
    }
    return true;
  });
}

/** The user's backups. */
export class Backups {
  private state: BackupState = { folder: null, busy: false, error: null, backups: [] };
  private readonly listeners = new Set<() => void>();

  /**
   * Prepares backups. Nothing happens until {@link Backups.start}.
   * @param folder - The backup folder.
   * @param notes - The user's notes.
   * @param assets - Where images are stored.
   */
  constructor(
    private readonly folder: BackupFolder,
    private readonly notes: Notes,
    private readonly assets: Assets,
  ) {}

  /**
   * Calls a function whenever the state changes.
   * @param listener - The function.
   * @returns A function that stops the calls.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Gives the current state.
   * @returns The same object until something changes.
   */
  readonly getSnapshot = (): BackupState => this.state;

  /**
   * Changes the state and tells the interface.
   * @param change - The parts that change.
   */
  private publish(change: Partial<BackupState>): void {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }

  /** Makes today's backup if there is none yet, and does so every day while the app is open. */
  async start(): Promise<void> {
    setInterval(() => void this.backUpDaily(), CHECK_INTERVAL);
    this.publish({ folder: await this.folder.path() });
    await this.backUpDaily();
  }

  /** Makes a backup unless there already is one from today. */
  async backUpDaily(): Promise<void> {
    if (!this.state.folder || this.state.busy) return;
    await this.attempt(async () => {
      const { backups } = await this.folder.list();
      const today = backupName(new Date()).slice(0, "FloatNote 2026-12-31".length);
      if (!backups.some((name) => name.startsWith(today))) await this.write();
    });
  }

  /** Makes a backup right away. */
  async backUpNow(): Promise<void> {
    if (!this.state.busy) await this.attempt(() => this.write());
  }

  /** Lets the user choose the backup folder, and makes a first backup there. */
  async choose(): Promise<void> {
    try {
      const folder = await this.folder.choose();
      if (!folder) return;
      this.publish({ folder, backups: [] });
    } catch (error) {
      this.publish({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    await this.backUpNow();
  }

  /** Stops making backups. Those already made stay in the folder. */
  async turnOff(): Promise<void> {
    await this.folder.forget();
    this.publish({ folder: null, error: null, backups: [] });
  }

  /**
   * Runs something in the backup folder, and shows the result or what went wrong.
   * @param action - What to run.
   */
  private async attempt(action: () => Promise<void>): Promise<void> {
    this.publish({ busy: true });
    let error: string | null = null;
    try {
      await action();
      this.publish({ backups: (await this.folder.list()).backups.sort().reverse() });
    } catch (reason) {
      console.error(reason);
      error = reason instanceof Error ? reason.message : String(reason);
    }
    this.publish({ busy: false, error });
  }

  /** Writes a backup, then deletes those that are no longer needed. */
  private async write(): Promise<void> {
    // An empty app on a new computer is not worth a backup.
    if (this.notes.getSnapshot().library.notebooks.length === 0) return;
    const now = new Date();
    const { zip, images } = await packNotes(this.notes);
    const present = new Set((await this.folder.list()).images);
    // Pictures first, so that a finished backup is never missing any.
    for (const [hash, name] of images) {
      const asset = present.has(name) ? undefined : await this.notes.storage.getAsset(hash);
      if (asset) await this.folder.write("image", name, new Uint8Array(asset.data));
    }
    await this.folder.write("backup", backupName(now), zip);
    for (const name of outdated((await this.folder.list()).backups, now)) await this.folder.delete(name);
  }

  /**
   * Reads a backup.
   * @param name - Its file name.
   * @returns The backup.
   */
  read(name: string): Promise<Uint8Array> {
    return this.folder.read("backup", name);
  }

  /**
   * Adds a notebook from a backup next to the current ones. It is a copy, so nothing is
   * overwritten, and it also works for notes that were deleted on every device.
   * @param name - The backup's file name, for the title.
   * @param zip - The backup.
   * @param notebook - The notebook to restore.
   * @returns The id of the new notebook, and how many pictures could not be found.
   */
  async restore(name: string, zip: Uint8Array, notebook: SavedNotebook): Promise<{ notebookId: string; missing: number }> {
    const { sections, images } = unpackNotebook(zip, notebook);
    let missing = 0;
    const files = new Map((await this.folder.list()).images.map((file) => [file.split(".")[0]!, file]));
    for (const hash of images) {
      if (await this.notes.storage.getAsset(hash)) continue;
      const file = files.get(hash);
      if (!file) missing++;
      else {
        const data = new Uint8Array(await this.folder.read("image", file));
        await this.assets.save(new Blob([data], { type: imageType(file) }));
      }
    }
    const date = backupTime(name).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
    const notebookId = await this.notes.addNotebook(`${notebook.title} (${date})`, sections);
    return { notebookId, missing };
  }
}
