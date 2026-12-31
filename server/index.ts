/**
 * @file The sync server, a Cloudflare Worker that runs in the owner's own free account. It keeps a
 * log of every device's changes and hands each device the entries it is missing.
 *
 * - `POST /claim` makes the caller's key the only one the server accepts. The first caller wins.
 * - `POST /sync` stores a device's changes and returns those it was missing.
 * - `GET /live` is a WebSocket that says "changed" when another device has sent something.
 * - `PUT` and `GET /assets/<hash>` store and return an image.
 *
 * Cloudflare answers requests for the web version itself, see `assets` in `wrangler.jsonc`.
 */
import { DurableObject } from "cloudflare:workers";
import * as Y from "yjs";
import { ASSET_PREFIX, decodeRequest, encodeResponse, type Change } from "../src/sync/protocol";

/** What `wrangler.jsonc` gives the Worker. */
interface Env {
  STORE: DurableObjectNamespace<Store>;
}

/** Values are stored in pieces of this size, well below the database's limit for one value. */
const PIECE = 1024 * 1024;
/** A response stops growing after this many bytes, and the device asks again for the rest. */
const RESPONSE_SIZE = 4 * 1024 * 1024;
/** A document with this many entries in the log has them merged into one. */
const MERGE_AT = 64;
/** The largest image accepted. */
const MAX_ASSET = 30 * 1024 * 1024;

/** The desktop app is not served from this address, so it asks for permission. The key is what protects the notes. */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, PUT",
  "Access-Control-Max-Age": "86400",
};

/**
 * Hashes bytes.
 * @param data - The bytes.
 * @returns The SHA-256 hash in hexadecimal.
 */
async function sha256(data: BufferSource): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Splits bytes into pieces that fit in the database.
 * @param data - The bytes.
 * @returns At least one piece.
 */
function pieces(data: Uint8Array): Uint8Array[] {
  const list = [data.subarray(0, PIECE)];
  for (let at = PIECE; at < data.length; at += PIECE) list.push(data.subarray(at, at + PIECE));
  return list;
}

/**
 * Puts pieces back together.
 * @param parts - The pieces, in order.
 * @returns The bytes.
 */
function join(parts: ArrayBuffer[]): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(new Uint8Array(part), at);
    at += part.byteLength;
  }
  return whole;
}

/**
 * A database. The one named "notes" holds the key and the log. Images are spread over sixteen
 * others, because one database may only hold 1 GB on the free plan.
 */
export class Store extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  /**
   * Opens the database.
   * @param ctx - Its storage and connections.
   * @param env - The Worker's settings.
   */
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS log (seq INTEGER, part INTEGER, doc TEXT, data BLOB, PRIMARY KEY (seq, part)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS log_doc ON log (doc);
      CREATE TABLE IF NOT EXISTS assets (hash TEXT, part INTEGER, type TEXT, data BLOB, PRIMARY KEY (hash, part)) WITHOUT ROWID;
    `);
    // Answered without waking this object, so that open apps cost nothing while idle.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /**
   * Checks a key.
   * @param hash - The hash of the caller's key.
   * @param claim - Whether to accept it from now on if there is no key yet.
   * @returns Whether it is the right key.
   */
  allows(hash: string, claim: boolean): boolean {
    const [row] = this.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'key'").toArray();
    if (row) return row.value === hash;
    if (claim) this.sql.exec("INSERT INTO meta VALUES ('key', ?)", hash);
    return claim;
  }

  /**
   * Finds the end of the log.
   * @returns The last position, or 0 when the log is empty.
   */
  private end(): number {
    return this.sql.exec<{ seq: number | null }>("SELECT max(seq) AS seq FROM log").one().seq ?? 0;
  }

  /**
   * Adds an entry to the log.
   * @param seq - Its position.
   * @param change - The entry.
   */
  private write(seq: number, change: Change): void {
    pieces(change.data).forEach((data, part) =>
      this.sql.exec("INSERT INTO log VALUES (?, ?, ?, ?)", seq, part, change.doc, data),
    );
  }

  /**
   * Reads the log after a position, up to the size limit of a response.
   * @param after - The position.
   * @returns The entries, the position of the last one, and whether there are more.
   */
  private read(after: number): { changes: Change[]; cursor: number; more: boolean } {
    const changes: Change[] = [];
    let current = null as { seq: number; doc: string; parts: ArrayBuffer[] } | null;
    let size = 0;
    let more = false;
    const rows = this.sql.exec<{ seq: number; doc: string; data: ArrayBuffer }>(
      "SELECT seq, doc, data FROM log WHERE seq > ? ORDER BY seq, part",
      after,
    );
    for (const { seq, doc, data } of rows) {
      if (seq !== current?.seq) {
        // Only stops between entries, never inside one.
        if (size > RESPONSE_SIZE) {
          more = true;
          break;
        }
        if (current) changes.push({ doc: current.doc, data: join(current.parts) });
        current = { seq, doc, parts: [] };
      }
      current.parts.push(data);
      size += data.byteLength;
    }
    if (current) changes.push({ doc: current.doc, data: join(current.parts) });
    return { changes, cursor: current?.seq ?? after, more };
  }

  /**
   * Stores a change.
   * @param change - The change.
   * @returns Whether the log grew.
   */
  private add(change: Change): boolean {
    const { doc, data } = change;
    // Deleting is final: an edit made offline to a page that is gone has nowhere to go.
    if (this.sql.exec("SELECT 1 FROM log WHERE doc = ? AND length(data) = 0 LIMIT 1", doc).toArray().length) return false;
    if (data.length === 0) this.sql.exec("DELETE FROM log WHERE doc = ?", doc);
    // One announcement of an image is enough.
    else if (doc.startsWith(ASSET_PREFIX) && this.sql.exec("SELECT 1 FROM log WHERE doc = ? LIMIT 1", doc).toArray().length) {
      return false;
    }
    this.write(this.end() + 1, change);
    return true;
  }

  /**
   * Merges a document's entries when there are many. The merged entry takes the position of the
   * last one: a device that is past it had all of them, and any other device gets them together.
   * @param doc - The document's name.
   */
  private merge(doc: string): void {
    const rows = this.sql
      .exec<{ seq: number; data: ArrayBuffer }>("SELECT seq, data FROM log WHERE doc = ? ORDER BY seq, part", doc)
      .toArray();
    const entries = Map.groupBy(rows, (row) => row.seq);
    if (entries.size < MERGE_AT) return;
    const merged = new Y.Doc();
    merged.transact(() => {
      for (const parts of entries.values()) Y.applyUpdate(merged, join(parts.map((p) => p.data)));
    });
    this.sql.exec("DELETE FROM log WHERE doc = ?", doc);
    this.write(rows.at(-1)!.seq, { doc, data: Y.encodeStateAsUpdate(merged) });
    merged.destroy();
  }

  /**
   * Answers `/sync` and `/live`, for callers whose key was checked.
   * @param request - The request.
   * @returns The response.
   */
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === "/live") {
      const { 0: client, 1: server } = new WebSocketPair();
      // Lets this object sleep while the connection stays open.
      this.ctx.acceptWebSocket(server, [new URL(request.url).searchParams.get("device") || "unknown"]);
      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: { "Sec-WebSocket-Protocol": "floatnote" },
      });
    }
    const { device, after, changes } = decodeRequest(new Uint8Array(await request.arrayBuffer()));
    const response = this.ctx.storage.transactionSync(() => {
      const missing = this.read(after);
      const added = changes.filter((change) => this.add(change));
      // Skips the device's own changes, unless it still has to fetch older ones first.
      if (!missing.more) missing.cursor = Math.max(missing.cursor, this.end());
      for (const doc of new Set(added.map((c) => c.doc))) if (!doc.startsWith(ASSET_PREFIX)) this.merge(doc);
      return { ...missing, added: added.length };
    });
    if (response.added) this.notify(device);
    return new Response(encodeResponse(response));
  }

  /**
   * Tells the other devices to fetch what is new.
   * @param from - The device that sent it.
   */
  private notify(from: string): void {
    for (const socket of this.ctx.getWebSockets()) {
      if (!this.ctx.getTags(socket).includes(from)) socket.send("changed");
    }
  }

  /**
   * Finishes closing a connection.
   * @param socket - The connection.
   */
  webSocketClose(socket: WebSocket): void {
    socket.close();
  }

  /**
   * Stores an image.
   * @param hash - The hash of its contents.
   * @param type - Its media type.
   * @param data - Its contents.
   */
  putAsset(hash: string, type: string, data: ArrayBuffer): void {
    this.ctx.storage.transactionSync(() =>
      pieces(new Uint8Array(data)).forEach((piece, part) =>
        this.sql.exec("INSERT OR IGNORE INTO assets VALUES (?, ?, ?, ?)", hash, part, type, piece),
      ),
    );
  }

  /**
   * Returns an image.
   * @param hash - The hash of its contents.
   * @returns The image as a response, or a 404.
   */
  getAsset(hash: string): Response {
    const rows = this.sql
      .exec<{ type: string; data: ArrayBuffer }>("SELECT type, data FROM assets WHERE hash = ? ORDER BY part", hash)
      .toArray();
    if (!rows[0]) return new Response("No such image", { status: 404 });
    return new Response(join(rows.map((r) => r.data)), {
      headers: { "Content-Type": rows[0].type, "X-Content-Type-Options": "nosniff" },
    });
  }
}

/**
 * Answers a request.
 * @param request - The request.
 * @param env - The Worker's settings.
 * @returns The response.
 */
async function handle(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/") return new Response("FloatNote's sync server is running. Paste this address into the app.");
  // Browsers cannot set headers on a WebSocket, so there the key comes as a second protocol name.
  const key =
    pathname === "/live"
      ? request.headers.get("Sec-WebSocket-Protocol")?.split(/,\s*/)[1]
      : request.headers.get("Authorization")?.replace(/^Bearer /, "");
  const notes = env.STORE.get(env.STORE.idFromName("notes"));
  const claim = pathname === "/claim" && request.method === "POST";
  // Keys are 256 random bits, so nothing shorter can be real.
  if (!key || key.length < 40 || !(await notes.allows(await sha256(new TextEncoder().encode(key)), claim))) {
    return new Response("Wrong key", { status: 401 });
  }
  if (claim) return new Response(null, { status: 204 });
  if (pathname === "/sync" && request.method === "POST") return notes.fetch(request);
  if (pathname === "/live" && request.headers.get("Upgrade") === "websocket") return notes.fetch(request);

  const hash = /^\/assets\/([0-9a-f]{64})$/.exec(pathname)?.[1];
  if (!hash) return new Response("Not found", { status: 404 });
  const assets = env.STORE.get(env.STORE.idFromName(`assets-${hash[0]}`));
  if (request.method === "GET") return assets.getAsset(hash);
  if (request.method !== "PUT") return new Response("Not found", { status: 404 });
  if (Number(request.headers.get("Content-Length")) > MAX_ASSET) return new Response("Too large", { status: 413 });
  const data = await request.arrayBuffer();
  if (data.byteLength > MAX_ASSET) return new Response("Too large", { status: 413 });
  // Catches an upload that was cut off.
  if ((await sha256(data)) !== hash) return new Response("The contents do not match the hash", { status: 400 });
  await assets.putAsset(hash, request.headers.get("Content-Type") ?? "", data);
  return new Response(null, { status: 204 });
}

export default {
  /**
   * Answers a request, letting the apps read the response.
   * @param request - The request.
   * @param env - The Worker's settings.
   * @returns The response.
   */
  async fetch(request, env): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const response = await handle(request, env).catch((error: unknown) => {
      console.error(error);
      return new Response(error instanceof Error ? error.message : String(error), { status: 500 });
    });
    // A WebSocket response has to be returned untouched.
    if (response.webSocket) return response;
    const readable = new Response(response.body, response);
    for (const [name, value] of Object.entries(CORS)) readable.headers.set(name, value);
    return readable;
  },
} satisfies ExportedHandler<Env>;
