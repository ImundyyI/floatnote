import { Editor } from "@tiptap/core";
import { DOMParser, DOMSerializer } from "@tiptap/pm/model";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { pageExtensions, plainText } from "../editor/extensions";
import { insertDrawing, packDrawings, takeNewDrawing, unpackDrawings } from "./extension";
import { watchPen, type PenTarget } from "./pointer";
import { decodeStroke, drawingHeight, drawStroke, encodeStroke, strokesOf, toSvg, touches, type Stroke } from "./strokes";
import { getTools, setTools } from "./tools";

const stroke: Stroke = { tool: "pen", color: "ink", size: 4, points: [[10, 20, 0.5], [60.2, 20, 1], [110, 20, 0]] };

it("stores a stroke compactly and reads it back", () => {
  const data = encodeStroke(stroke);
  expect(data.length).toBeLessThan(32);
  const read = decodeStroke(data)!;
  expect(read).toMatchObject({ tool: "pen", color: "ink", size: 4 });
  read.points.flat().forEach((value, i) => expect(value).toBeCloseTo(stroke.points.flat()[i]!, 1));
});

it("skips strokes from a newer version instead of failing", () => {
  expect(drawStroke(new Uint8Array([2, 9, 9]))).toBeNull();
});

it("erases a stroke between its points, and only where it is", () => {
  const drawn = drawStroke(encodeStroke(stroke))!;
  expect(touches(drawn, [35, 24], 8)).toBe(true);
  expect(touches(drawn, [35, 40], 8)).toBe(false);
  expect(touches(drawn, [130, 20], 8)).toBe(false);
});

it("grows as strokes get near the bottom", () => {
  const low = drawStroke(encodeStroke({ ...stroke, points: [[10, 500, 0.5]] }))!;
  expect(drawingHeight([])).toBeLessThan(500);
  expect(drawingHeight([low])).toBeGreaterThan(600);
});

it("cannot be tricked into writing markup into a backup", () => {
  const drawn = drawStroke(encodeStroke({ ...stroke, color: '"/><script>' }))!;
  expect(toSvg([drawn])).not.toContain("<script");
});

it("merges strokes drawn on two devices at once", () => {
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  strokesOf(a, "x").push([encodeStroke(stroke)]);
  strokesOf(b, "x").push([encodeStroke({ ...stroke, tool: "highlighter" })]);
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const tools = [a, b].map((doc) => strokesOf(doc, "x").toArray().map((data) => decodeStroke(data)!.tool));
  expect(tools[0]).toHaveLength(2);
  expect(tools[0]).toEqual(tools[1]);
});

it("copies a drawing to another page through the clipboard, as a drawing of its own", () => {
  const [from, to] = [new Y.Doc(), new Y.Doc()];
  const editor = new Editor({ extensions: pageExtensions() });
  insertDrawing(editor);
  const { id } = editor.state.doc.firstChild!.attrs;
  expect(takeNewDrawing(id)).toBe(true);
  strokesOf(from, id).push([encodeStroke(stroke), encodeStroke(stroke)]);
  expect(plainText(editor.state.doc)).toBe("Drawing");

  // As the browser does it, by way of HTML.
  const html = document.createElement("div");
  const packed = packDrawings(from, editor.state.doc.slice(0));
  html.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(packed.content));
  html.innerHTML = String(html.innerHTML);
  const pasted = unpackDrawings(to, DOMParser.fromSchema(editor.schema).parseSlice(html));
  const { attrs } = pasted.content.firstChild!;
  expect(attrs.id).not.toBe(id);
  expect(attrs.strokes).toBeNull();
  expect(strokesOf(to, attrs.id)).toHaveLength(2);
  editor.destroy();
});

/** Sends a pointer event, which jsdom has no class for. */
const point = (element: Element, type: string, pointerType: string, fields: object = {}) =>
  element.dispatchEvent(Object.assign(new MouseEvent(type, { cancelable: true, clientX: 5, clientY: 6 }), { pointerType, pointerId: 1, pressure: 0.5, ...fields }));

let svg: SVGSVGElement;
let stop: () => void;
let active: boolean;
const calls = { start: vi.fn(), move: vi.fn(), end: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  setTools({ finger: true, penSeen: false });
  active = false;
  svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  // There is no real pointer to capture.
  svg.setPointerCapture = () => {};
  const target: PenTarget = { ...calls, isActive: () => active, activate: () => (active = true) };
  stop = watchPen(svg, target);
});
afterEach(() => stop());

it("draws with a pen right away, and lets fingers scroll from then on", () => {
  point(svg, "pointerdown", "pen");
  // A palm resting on the screen.
  point(svg, "pointerdown", "touch", { pointerId: 2 });
  point(svg, "pointermove", "touch", { pointerId: 2 });
  point(svg, "pointermove", "pen", { getCoalescedEvents: () => [1, 2, 3].map((x) => ({ clientX: x, clientY: 0, pointerType: "pen", pressure: 1 })) });
  point(svg, "pointercancel", "pen");
  expect(calls.start).toHaveBeenCalledExactlyOnceWith([5, 6, 0.5], false);
  expect(calls.move).toHaveBeenCalledExactlyOnceWith([[1, 0, 1], [2, 0, 1], [3, 0, 1]]);
  expect(calls.end).toHaveBeenCalledExactlyOnceWith(true);
  expect(getTools().finger).toBe(false);
  point(svg, "pointerdown", "touch");
  expect(calls.start).toHaveBeenCalledTimes(1);
});

it("draws with a finger only once the drawing was tapped, and not with two", () => {
  point(svg, "pointerdown", "touch");
  expect(calls.start).not.toHaveBeenCalled();
  svg.dispatchEvent(new MouseEvent("click"));
  point(svg, "pointerdown", "touch");
  expect(calls.start).toHaveBeenCalledWith([5, 6, 0], false);
  point(svg, "pointerdown", "touch", { pointerId: 2 });
  expect(calls.end).toHaveBeenCalledExactlyOnceWith(false);
});

it("keeps a pencil from scrolling the page, but not a finger", () => {
  const touch = (touchType: string) => {
    const event = Object.assign(new Event("touchmove", { cancelable: true }), { touches: [{}], changedTouches: [{ touchType }] });
    svg.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(touch("stylus")).toBe(true);
  expect(touch("direct")).toBe(false);
});
