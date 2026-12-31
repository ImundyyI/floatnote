/**
 * @file Keeps this device and the sync server in step. The notes on the device always come first:
 * every edit is stored there, together with a note to send it, and this sends it when it can.
 */
import type { Asset, Connection, Storage } from "../store/storage";
import { decodeResponse, encodeRequest } from "./protocol";

/** How long edits are collected before they are sent. Fewer messages keep the free plan sufficient. */
const SEND_DELAY = 2500;
/** The first wait after a failure. It doubles each time. */
const RETRY_DELAY = 5000;
/** The longest wait after a failure. */
const MAX_RETRY_DELAY = 5 * 60_000;
/** How often the live connection is tested, since a dropped one can look open for a long time. */
const PING_INTERVAL = 45_000;
/** How long the server may take to answer. Large, for images on slow connections. */
const TIMEOUT = 120_000;

/** What the interface shows about sync. */
export interface SyncState {
  /** `refused` needs the user. Everything else sorts itself out. */
  status: "off" | "syncing" | "synced" | "offline" | "failed" | "refused";
  /** What went wrong, for `failed` and `refused`. */
  message: string | null;
  /** When everything was last in step, in milliseconds since 1970. */
  lastSync: number | null;
}

/** An answer from the server that is not a success. */
class ServerError extends Error {
  /**
   * Describes the answer.
   * @param status - Its HTTP status.
   * @param text - Its text.
   */
  constructor(
    readonly status: number,
    text: string,
  ) {
    super(status >= 500 || status === 429 ? `The sync server is not available right now (${status}).` : text);
  }
}

/** Settings for tests and for devices with little space. */
export interface SyncOptions {
  /** Whether to fetch every image right away, so that all of them show offline. */
  fetchImages: boolean;
  /** Called after changes from other devices were stored. */
  onReceived?: () => Promise<void>;
  sendDelay?: number;
}

/**
 * Reads what the user pasted: a server's address, or a sync code, which is the address with the
 * key after a `#`.
 * @param input - What they pasted.
 * @returns The address, and the key if there was one.
 */
export function parseSyncCode(input: string): { url: string; key: string | null } {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    throw new Error("That is not a web address.");
  }
  // The key must never travel unencrypted. Testing on the same machine is the exception.
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("The address has to start with https://");
  }
  return { url: url.origin, key: url.hash.slice(1) || null };
}

/** The connection to the sync server. */
export class Sync {
  private state: SyncState = { status: "off", message: null, lastSync: null };
  private readonly listeners = new Set<() => void>();
  private connection: Connection | null = null;
  private socket: WebSocket | null = null;
  /** The exchange in progress. */
  private running: Promise<void> | null = null;
  /** Set when something new came up during an exchange. */
  private again = false;
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Failed exchanges in a row. */
  private failures = 0;
  /** Live connections in a row that ended without having worked. */
  private dropped = 0;

  /**
   * Prepares sync. Nothing happens until {@link Sync.start}.
   * @param storage - The notes on this device.
   * @param options - Settings.
   */
  constructor(
    private readonly storage: Storage,
    private readonly options: SyncOptions,
  ) {
    storage.onOutgoing = () => {
      // Not restarted by further edits, so that long typing is still sent regularly.
      this.sendTimer ??= setTimeout(() => void this.syncNow(), options.sendDelay ?? SEND_DELAY);
    };
  }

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
  readonly getSnapshot = (): SyncState => this.state;

  /**
   * Changes the state and tells the interface.
   * @param change - The parts that change.
   */
  private publish(change: Partial<SyncState>): void {
    this.state = { ...this.state, message: null, ...change };
    this.listeners.forEach((listener) => listener());
  }

  /** Connects again if sync was on when the app was last used. */
  async start(): Promise<void> {
    this.connection = await this.storage.connection();
    if (this.connection) await this.syncNow();
  }

  /**
   * Turns sync on.
   * @param input - The server's address for the first device, or the sync code from another one.
   */
  async connect(input: string): Promise<void> {
    const { url, key } = parseSyncCode(input);
    const connection = { url, key: key ?? (await this.storage.ownKey()), device: crypto.randomUUID() };
    let answer: Response;
    try {
      answer = await this.request("/claim", { method: "POST" }, connection);
    } catch (error) {
      if (error instanceof ServerError && error.status === 401) {
        throw new Error(
          key
            ? "The server does not accept this sync code. Copy it again from a device that is connected."
            : "This server already belongs to other devices. Paste the sync code from one of them instead.",
        );
      }
      throw error instanceof ServerError ? error : new Error("There is no answer from that address.", { cause: error });
    }
    // Any other website would answer too, but not like this.
    if (answer.status !== 204) throw new Error("That address is not a FloatNote sync server.");
    this.stop();
    await this.running;
    await this.storage.connect(connection);
    this.connection = connection;
    this.failures = 0;
    await this.syncNow();
  }

  /** Turns sync off on this device. The notes stay, here and on the server. */
  async disconnect(): Promise<void> {
    this.connection = null;
    this.stop();
    await this.running;
    await this.storage.disconnect();
    this.publish({ status: "off", lastSync: null });
  }

  /**
   * Gives the code that connects another device.
   * @returns The code, or null while sync is off. Anyone who has it can read the notes.
   */
  code(): string | null {
    return this.connection && `${this.connection.url}/#${this.connection.key}`;
  }

  /** Ends the live connection and all timers, without forgetting the server. */
  stop(): void {
    clearTimeout(this.sendTimer);
    clearTimeout(this.retryTimer);
    this.sendTimer = this.retryTimer = undefined;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  /** Sends what is waiting right away, for when the user leaves the app. */
  sendWaiting(): void {
    if (this.sendTimer) void this.syncNow();
  }

  /**
   * Brings this device and the server in step.
   * @returns A promise that settles when that has worked or failed. It never rejects.
   */
  syncNow(): Promise<void> {
    clearTimeout(this.sendTimer);
    clearTimeout(this.retryTimer);
    this.sendTimer = this.retryTimer = undefined;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (!this.connection) return Promise.resolve();
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Runs exchanges until both sides are in step, and plans the next try after a failure. */
  private async run(): Promise<void> {
    this.publish({ status: "syncing" });
    try {
      do {
        this.again = false;
        await this.exchangeNotes();
        // Notes come first, because images can take long.
        if (await this.sendAssets()) this.again = true;
        if (!this.again && this.options.fetchImages) await this.fetchAssets();
      } while (this.again && this.connection);
      if (!this.connection) return;
      this.failures = 0;
      this.listen();
      this.publish({ status: "synced", lastSync: Date.now() });
    } catch (error) {
      if (!this.connection) return;
      if (error instanceof ServerError && error.status === 401) {
        this.publish({
          status: "refused",
          message: "The sync server no longer accepts this device. Disconnect it, then connect it again.",
        });
        return;
      }
      console.warn(error);
      // Fetch reports every connection problem as a TypeError, and a timeout as a DOMException.
      const offline = error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError");
      if (offline) this.publish({ status: "offline" });
      else this.publish({ status: "failed", message: error instanceof Error ? error.message : String(error) });
      this.retryLater(this.failures++);
    }
  }

  /**
   * Plans the next try, later each time so as not to use up the free plan.
   * @param failures - How many tries have failed already.
   */
  private retryLater(failures: number): void {
    const delay = Math.min(MAX_RETRY_DELAY, RETRY_DELAY * 2 ** failures);
    this.retryTimer ??= setTimeout(() => void this.syncNow(), delay);
  }

  /**
   * Calls the server.
   * @param path - The path.
   * @param init - The request.
   * @param connection - The server to use, when it is not the current one yet.
   * @returns The response, if it was a success.
   */
  private async request(path: string, init: RequestInit = {}, connection = this.connection): Promise<Response> {
    if (!connection) throw new Error("Sync was turned off.");
    const response = await fetch(connection.url + path, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${connection.key}` },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) throw new ServerError(response.status, await response.text());
    return response;
  }

  /** Sends all waiting changes and fetches all missing ones. */
  private async exchangeNotes(): Promise<void> {
    let received = false;
    try {
      for (let more = true; more; ) {
        const connection = this.connection;
        if (!connection) return;
        const { keys, changes, cursor } = await this.storage.outgoing();
        const body = encodeRequest({ device: connection.device, after: cursor, changes });
        const answer = await this.request("/sync", { method: "POST", body });
        const response = decodeResponse(new Uint8Array(await answer.arrayBuffer()));
        // The user may have disconnected in the meantime.
        if (this.connection !== connection) return;
        await this.storage.receive(keys, response.changes, response.cursor);
        received ||= response.changes.length > 0;
        // A batch may have left something in the outbox, so ask once more after sending any.
        more = response.more || keys.length > 0;
      }
    } finally {
      if (received) await this.options.onReceived?.();
    }
  }

  /**
   * Sends the images the server does not have yet.
   * @returns Whether there were any, which the other devices still have to be told.
   */
  private async sendAssets(): Promise<boolean> {
    const hashes = await this.storage.outgoingAssets();
    for (const hash of hashes) {
      const asset = await this.storage.getAsset(hash);
      let sent = false;
      try {
        if (asset) {
          const init = { method: "PUT", body: asset.data, headers: { "Content-Type": asset.type } };
          await this.request(`/assets/${hash}`, init);
          sent = true;
        }
      } catch (error) {
        // An image that is too large would otherwise hold up everything after it, forever.
        if (!(error instanceof ServerError && error.status === 413)) throw error;
        console.warn(`Image ${hash} is too large to sync and stays on this device.`);
      }
      await this.storage.assetSent(hash, sent);
    }
    return hashes.length > 0;
  }

  /** Fetches the images other devices added, so that they also show offline. */
  private async fetchAssets(): Promise<void> {
    for (const hash of await this.storage.wantedAssets()) {
      if (this.again) return;
      await this.fetchAsset(hash);
    }
  }

  /**
   * Fetches one image and keeps it.
   * @param hash - The hash of its contents.
   * @returns The image, or null when the server does not have it.
   */
  private async fetchAsset(hash: string): Promise<Asset | null> {
    let asset: Asset | null = null;
    try {
      const response = await this.request(`/assets/${hash}`);
      asset = { type: response.headers.get("Content-Type") ?? "", data: await response.arrayBuffer() };
    } catch (error) {
      if (!(error instanceof ServerError && error.status === 404)) throw error;
    }
    await this.storage.receiveAsset(hash, asset);
    return asset;
  }

  /**
   * Fetches an image that a page needs right now.
   * @param hash - The hash of its contents.
   * @returns The image, or null when it cannot be had.
   */
  readonly fetchMissing = async (hash: string): Promise<Asset | null> => {
    if (!this.connection) return null;
    return this.fetchAsset(hash).catch(() => null);
  };

  /** Opens the live connection, over which the server says when another device sent something. */
  private listen(): void {
    if (this.socket || !this.connection) return;
    const { url, key, device } = this.connection;
    const socket = new WebSocket(`${url.replace(/^http/, "ws")}/live?device=${device}`, ["floatnote", key]);
    this.socket = socket;
    let answered = true;
    const ping = setInterval(() => {
      if (!answered) return socket.close();
      answered = false;
      if (socket.readyState === WebSocket.OPEN) socket.send("ping");
    }, PING_INTERVAL);
    socket.onopen = () => {
      // Something may have arrived between the last exchange and now.
      void this.syncNow();
    };
    socket.onmessage = (event) => {
      answered = true;
      this.dropped = 0;
      if (event.data === "changed") void this.syncNow();
    };
    socket.onclose = () => {
      clearInterval(ping);
      // Closed on purpose, or already replaced.
      if (this.socket !== socket) return;
      this.socket = null;
      this.retryLater(this.dropped++);
    };
  }
}
