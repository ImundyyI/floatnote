/** @file What the app and the server in `server/` say to each other. Both import this file. */
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";

/**
 * Goes up when messages change shape, and when pages can contain something new. An editor removes
 * what it does not know, so an older app must stop syncing until it is updated.
 * 2: drawings.
 */
const VERSION = 2;

/** Name prefix of the entries that announce an image. The hash of the image follows. */
export const ASSET_PREFIX = "asset:";

/** One entry of the server's log. */
export interface Change {
  /** The document it belongs to: `library`, `page:<id>`, or `asset:<hash>` for a new image. */
  doc: string;
  /** A Yjs update. Empty when the document was deleted for good. */
  data: Uint8Array;
}

/** What a device sends: its own changes, and how much of the log it has. */
export interface SyncRequest {
  /** Tells the server which device not to notify about these changes. */
  device: string;
  /** The last log position the device has. */
  after: number;
  changes: Change[];
}

/** What the server answers: the entries the device was missing. */
export interface SyncResponse {
  /** The log position the device has after storing these changes. */
  cursor: number;
  /** Whether there is more to fetch. */
  more: boolean;
  changes: Change[];
}

/**
 * Writes the changes of a message.
 * @param encoder - The message so far.
 * @param changes - The changes.
 */
function writeChanges(encoder: encoding.Encoder, changes: Change[]): void {
  encoding.writeVarUint(encoder, changes.length);
  for (const { doc, data } of changes) {
    encoding.writeVarString(encoder, doc);
    encoding.writeVarUint8Array(encoder, data);
  }
}

/**
 * Reads the changes of a message.
 * @param decoder - The message, at the point where they start.
 * @returns The changes.
 */
function readChanges(decoder: decoding.Decoder): Change[] {
  const changes: Change[] = [];
  for (let left = decoding.readVarUint(decoder); left > 0; left--) {
    changes.push({ doc: decoding.readVarString(decoder), data: decoding.readVarUint8Array(decoder) });
  }
  return changes;
}

/**
 * Starts reading a message.
 * @param bytes - The message.
 * @returns The message after its version number.
 */
function open(bytes: Uint8Array): decoding.Decoder {
  const decoder = decoding.createDecoder(bytes);
  if (decoding.readVarUint(decoder) !== VERSION) {
    throw new Error("This device and the sync server run different versions of FloatNote. Install the newest version on this device.");
  }
  return decoder;
}

/**
 * Encodes a request.
 * @param request - The request.
 * @returns Its bytes.
 */
export function encodeRequest(request: SyncRequest): Uint8Array<ArrayBuffer> {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, VERSION);
  encoding.writeVarString(encoder, request.device);
  encoding.writeVarUint(encoder, request.after);
  writeChanges(encoder, request.changes);
  return new Uint8Array(encoding.toUint8Array(encoder));
}

/**
 * Decodes a request.
 * @param bytes - Its bytes.
 * @returns The request.
 */
export function decodeRequest(bytes: Uint8Array): SyncRequest {
  const decoder = open(bytes);
  return {
    device: decoding.readVarString(decoder),
    after: decoding.readVarUint(decoder),
    changes: readChanges(decoder),
  };
}

/**
 * Encodes a response.
 * @param response - The response.
 * @returns Its bytes.
 */
export function encodeResponse(response: SyncResponse): Uint8Array<ArrayBuffer> {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, VERSION);
  encoding.writeVarUint(encoder, response.cursor);
  encoding.writeVarUint(encoder, response.more ? 1 : 0);
  writeChanges(encoder, response.changes);
  return new Uint8Array(encoding.toUint8Array(encoder));
}

/**
 * Decodes a response.
 * @param bytes - Its bytes.
 * @returns The response.
 */
export function decodeResponse(bytes: Uint8Array): SyncResponse {
  const decoder = open(bytes);
  return {
    cursor: decoding.readVarUint(decoder),
    more: decoding.readVarUint(decoder) === 1,
    changes: readChanges(decoder),
  };
}
