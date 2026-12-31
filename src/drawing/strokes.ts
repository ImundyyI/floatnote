/**
 * @file Pen strokes: how they are stored, drawn and erased. A drawing is a list of strokes in the
 * page's document, so strokes made on two devices merge like text does.
 */
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { getStroke } from "perfect-freehand";
import type * as Y from "yjs";

/** Drawings are this wide in their own units, and scaled to the screen. */
export const DRAWING_WIDTH = 800;
/** The height of an empty drawing. */
const MIN_HEIGHT = 260;
/** Free space kept below the lowest stroke, so that there is always room to go on. */
const ROOM_BELOW = 140;
/** Coordinates are stored in steps of a tenth. */
const PRECISION = 10;
/** The colour that follows the theme's text colour. */
export const INK = "ink";

/** One stroke of the pen. */
export interface Stroke {
  tool: "pen" | "highlighter";
  /** A CSS colour, or {@link INK}. */
  color: string;
  /** The width of the pen, in drawing units. */
  size: number;
  /** Position and pressure. The pressure is between 0 and 1, or 0 throughout when the device cannot tell. */
  points: [x: number, y: number, pressure: number][];
}

/** A stroke with what is needed to show it. */
export interface DrawnStroke extends Stroke {
  /** Identifies the stroke while the app is open. */
  key: number;
  /** Its outline, as an SVG path. */
  path: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Finds the strokes of a drawing.
 * @param doc - The page's document.
 * @param id - The drawing's id.
 * @returns The encoded strokes.
 */
export function strokesOf(doc: Y.Doc, id: string): Y.Array<Uint8Array> {
  return doc.getArray<Uint8Array>(`drawing:${id}`);
}

/**
 * Packs a stroke into a few bytes per point.
 * @param stroke - The stroke.
 * @returns The bytes.
 */
export function encodeStroke(stroke: Stroke): Uint8Array {
  const encoder = encoding.createEncoder();
  // The format's version, in case it ever has to change.
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint(encoder, stroke.tool === "highlighter" ? 1 : 0);
  encoding.writeVarString(encoder, stroke.color);
  encoding.writeVarUint(encoder, Math.round(stroke.size * PRECISION));
  encoding.writeVarUint(encoder, stroke.points.length);
  let [lastX, lastY] = [0, 0];
  for (const [px, py, pressure] of stroke.points) {
    const [x, y] = [Math.round(px * PRECISION), Math.round(py * PRECISION)];
    // Neighbouring points are close, so the difference takes less space than the position.
    encoding.writeVarInt(encoder, x - lastX);
    encoding.writeVarInt(encoder, y - lastY);
    encoding.writeUint8(encoder, Math.round(Math.min(1, Math.max(0, pressure)) * 255));
    [lastX, lastY] = [x, y];
  }
  return encoding.toUint8Array(encoder);
}

/**
 * Unpacks a stroke.
 * @param data - The bytes.
 * @returns The stroke, or null when a newer version of the app wrote it.
 */
export function decodeStroke(data: Uint8Array): Stroke | null {
  const decoder = decoding.createDecoder(data);
  if (decoding.readVarUint(decoder) !== 1) return null;
  const tool = decoding.readVarUint(decoder) === 1 ? "highlighter" : "pen";
  const color = decoding.readVarString(decoder);
  const size = decoding.readVarUint(decoder) / PRECISION;
  const points: Stroke["points"] = [];
  let [x, y] = [0, 0];
  for (let left = decoding.readVarUint(decoder); left > 0; left--) {
    x += decoding.readVarInt(decoder);
    y += decoding.readVarInt(decoder);
    points.push([x / PRECISION, y / PRECISION, decoding.readUint8(decoder) / 255]);
  }
  return { tool, color, size, points };
}

/**
 * Finds the outline of a stroke, wider where the pen was pressed harder.
 * @param stroke - The stroke.
 * @param done - Whether the pen was lifted.
 * @returns The outline as an SVG path.
 */
export function strokePath(stroke: Stroke, done: boolean): string {
  const outline = getStroke(stroke.points, {
    size: stroke.size,
    thinning: stroke.tool === "pen" ? 0.6 : 0,
    smoothing: 0.5,
    streamline: 0.35,
    // Without a pressure sensor, faster parts are drawn thinner instead.
    simulatePressure: stroke.points.every(([, , pressure]) => pressure === 0),
    last: done,
  });
  if (outline.length === 0) return "";
  /**
   * Writes a coordinate briefly.
   * @param value - The coordinate.
   * @returns The text.
   */
  const n = (value: number) => value.toFixed(1);
  // Curves through the middle of each pair of outline points look smooth.
  const parts = outline.map(([x, y], i) => {
    const [nextX, nextY] = outline[(i + 1) % outline.length]!;
    return `${n(x)},${n(y)} ${n((x + nextX) / 2)},${n((y + nextY) / 2)}`;
  });
  const [x, y] = outline[0]!;
  return `M${n(x)},${n(y)}Q${parts.join(" ")}Z`;
}

/** Strokes never change once made, so each is only prepared once. */
const drawn = new WeakMap<Uint8Array, DrawnStroke | null>();
let nextKey = 0;

/**
 * Prepares a stored stroke for showing.
 * @param data - The encoded stroke.
 * @returns The stroke, or null when it cannot be read.
 */
export function drawStroke(data: Uint8Array): DrawnStroke | null {
  let result = drawn.get(data);
  if (result === undefined) {
    const stroke = decodeStroke(data);
    result = null;
    if (stroke && stroke.points.length > 0) {
      const [xs, ys] = [stroke.points.map((p) => p[0]), stroke.points.map((p) => p[1])];
      const half = stroke.size / 2;
      result = {
        ...stroke,
        key: nextKey++,
        path: strokePath(stroke, true),
        left: Math.min(...xs) - half,
        top: Math.min(...ys) - half,
        right: Math.max(...xs) + half,
        bottom: Math.max(...ys) + half,
      };
    }
    drawn.set(data, result);
  }
  return result;
}

/**
 * Decides how high a drawing is. It grows by itself as strokes get near the bottom.
 * @param strokes - Its strokes.
 * @returns The height in drawing units.
 */
export function drawingHeight(strokes: readonly DrawnStroke[]): number {
  return Math.ceil(strokes.reduce((height, s) => Math.max(height, s.bottom + ROOM_BELOW), MIN_HEIGHT));
}

/**
 * Finds how far a point is from a line between two others.
 * @param point - The point.
 * @param a - One end of the line.
 * @param b - The other end.
 * @returns The distance.
 */
function distance(point: readonly number[], a: readonly number[], b: readonly number[]): number {
  const [px, py, ax, ay] = [point[0]!, point[1]!, a[0]!, a[1]!];
  const [dx, dy] = [b[0]! - ax, b[1]! - ay];
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - ax - along * dx, py - ay - along * dy);
}

/**
 * Tells whether the eraser touches a stroke.
 * @param stroke - The stroke.
 * @param at - Where the eraser is.
 * @param radius - The eraser's radius.
 * @returns Whether it does.
 */
export function touches(stroke: DrawnStroke, at: readonly [number, number], radius: number): boolean {
  const [x, y] = at;
  if (x < stroke.left - radius || x > stroke.right + radius || y < stroke.top - radius || y > stroke.bottom + radius) {
    return false;
  }
  const reach = radius + stroke.size / 2;
  return stroke.points.some((point, i) => distance(at, point, stroke.points[i + 1] ?? point) <= reach);
}

/**
 * Writes a drawing as an SVG file, for backups.
 * @param strokes - Its strokes.
 * @returns The file's contents.
 */
export function toSvg(strokes: readonly DrawnStroke[]): string {
  const height = drawingHeight(strokes);
  const paths = strokes.map((s) => {
    // The colours are made for the app's dark background, so the file brings that along.
    const fill = s.color === INK ? "#c0caf5" : s.color.replace(/[^#\w(),.% -]/g, "");
    return `<path d="${s.path}" fill="${fill}"${s.tool === "highlighter" ? ' fill-opacity="0.35"' : ""}/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${DRAWING_WIDTH} ${height}"><rect width="100%" height="100%" fill="#1a1b26"/>${paths.join("")}</svg>`;
}
