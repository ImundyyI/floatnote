/** @file The folder backups go to. Only the desktop app has one, see `src-tauri/src/backup.rs`. */
import { invoke } from "@tauri-apps/api/core";

/** A file in the folder is one backup, or a picture that all backups share. */
export type FileKind = "backup" | "image";

/** Access to the backup folder. */
export interface BackupFolder {
  /** Gives the folder's path, or null when none was chosen. */
  path(): Promise<string | null>;
  /** Lets the user choose a folder. Gives null when they changed their mind. */
  choose(): Promise<string | null>;
  /** Stops using the folder. Its files stay. */
  forget(): Promise<void>;
  /** Lists the names of the files in the folder. */
  list(): Promise<{ backups: string[]; images: string[] }>;
  /** Stores a file. */
  write(kind: FileKind, name: string, data: Uint8Array): Promise<void>;
  /** Reads a file. */
  read(kind: FileKind, name: string): Promise<Uint8Array>;
  /** Deletes a backup. */
  delete(name: string): Promise<void>;
}

/** The folder on this computer, reached through the desktop shell. */
export const desktopFolder: BackupFolder = {
  path: () => invoke("backup_folder"),
  choose: () => invoke("backup_choose"),
  forget: () => invoke("backup_forget"),
  list: () => invoke("backup_list"),
  write: (kind, name, data) => invoke("backup_write", data, { headers: { kind, name } }),
  read: async (kind, name) => new Uint8Array(await invoke<ArrayBuffer>("backup_read", { kind, name })),
  delete: (name) => invoke("backup_delete", { name }),
};
