/**
 * @file Images on pages. A page refers to an image as `asset:<hash>`, and the image itself is
 * stored once under that hash. This keeps page documents small, which matters for sync.
 */
import type { Asset, Storage } from "./storage";

/** Marks an image address as stored on the device. */
const PREFIX = "asset:";

/** Saves images and turns their addresses into ones the browser can show. */
export class Assets {
  private readonly urls = new Map<string, Promise<string | null>>();
  /**
   * Fetches an image that is not on this device. Sync replaces this.
   * @returns The image, or null when it cannot be had.
   */
  fetchMissing: (hash: string) => Promise<Asset | null> = async () => null;

  /**
   * Prepares the image store.
   * @param storage - The database.
   */
  constructor(private readonly storage: Storage) {}

  /**
   * Stores an image.
   * @param blob - The image.
   * @returns Its `asset:` address.
   */
  async save(blob: Blob): Promise<string> {
    const data = await blob.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    const hash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await this.storage.putAsset(hash, { type: blob.type, data });
    // An earlier look-up may have found nothing.
    this.urls.delete(hash);
    return PREFIX + hash;
  }

  /**
   * Finds the address to show an image from.
   * @param src - An `asset:` address, or an ordinary one, which is returned as it is.
   * @returns The address, or null when the image cannot be found.
   */
  url(src: string): Promise<string | null> {
    if (!src.startsWith(PREFIX)) return Promise.resolve(src);
    const hash = src.slice(PREFIX.length);
    let url = this.urls.get(hash);
    if (!url) {
      url = this.load(hash);
      this.urls.set(hash, url);
    }
    return url;
  }

  /**
   * Loads an image from this device, or else from the sync server.
   * @param hash - The hash of its contents.
   * @returns The address to show it from, or null when it cannot be found.
   */
  private async load(hash: string): Promise<string | null> {
    const asset = (await this.storage.getAsset(hash)) ?? (await this.fetchMissing(hash));
    if (asset) return URL.createObjectURL(new Blob([asset.data], { type: asset.type }));
    // It may still be on its way from another device, so look again next time.
    this.urls.delete(hash);
    return null;
  }
}
