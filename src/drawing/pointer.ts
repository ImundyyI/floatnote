/**
 * @file Turns pointer events on a drawing into strokes. A pen always draws and a finger scrolls
 * the page, unless the user lets fingers draw.
 */
import { getTools, sawPen } from "./tools";

/** A point in window coordinates, with pressure from 0 to 1, or 0 when unknown. */
export type ScreenPoint = [x: number, y: number, pressure: number];

/** What a drawing does with the pen. */
export interface PenTarget {
  /** Whether the drawing is being worked on. Fingers only draw then. */
  isActive: () => boolean;
  /** The user wants to work on the drawing. */
  activate: () => void;
  /** The pen was put down. `erase` is set when it was its eraser end. */
  start: (point: ScreenPoint, erase: boolean) => void;
  move: (points: ScreenPoint[]) => void;
  /** The pen was lifted. When `keep` is not set, it was not meant as a stroke. */
  end: (keep: boolean) => void;
}

/** Only Safari tells a pencil from a finger in touch events. */
type SafariTouch = Touch & { touchType?: "direct" | "stylus" };

/**
 * Reads a pointer event.
 * @param event - The event.
 * @returns Its point.
 */
function pointOf(event: PointerEvent): ScreenPoint {
  // Mice and fingers report a fixed pressure, which says nothing.
  return [event.clientX, event.clientY, event.pointerType === "pen" ? event.pressure : 0];
}

/**
 * Watches an element for drawing.
 * @param element - The element.
 * @param target - What to call.
 * @returns A function that stops watching.
 */
export function watchPen(element: SVGSVGElement, target: PenTarget): () => void {
  /** The pointer that is drawing. */
  let current: { id: number; type: string } | null = null;

  /**
   * Starts a stroke.
   * @param event - The press.
   */
  const onDown = (event: PointerEvent) => {
    if (event.pointerType === "pen") sawPen();
    if (event.pointerType === "touch") {
      // Two fingers scroll or zoom, so the first one was not drawing either. A pen ignores the palm.
      if (current?.type === "touch") {
        current = null;
        target.end(false);
        return;
      }
      if (current || !target.isActive() || !getTools().finger) return;
    }
    if (current || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    target.activate();
    current = { id: event.pointerId, type: event.pointerType };
    // Keeps the stroke going when it leaves the drawing.
    element.setPointerCapture?.(event.pointerId);
    // Some pens report their eraser end as button 5.
    target.start(pointOf(event), event.button === 5);
  };
  /**
   * Continues the stroke.
   * @param event - The movement.
   */
  const onMove = (event: PointerEvent) => {
    if (event.pointerId !== current?.id) return;
    // A pencil reports more positions than the screen shows, and these make curves smoother.
    const events = event.getCoalescedEvents?.() ?? [];
    target.move((events.length > 0 ? events : [event]).map(pointOf));
  };
  /**
   * Ends the stroke.
   * @param event - The release.
   */
  const onEnd = (event: PointerEvent) => {
    if (event.pointerId !== current?.id) return;
    const { type } = current;
    current = null;
    // A finger is cancelled when the system takes it for scrolling. A pen stroke is worth keeping.
    target.end(event.type === "pointerup" || type === "pen");
  };
  /** Activates the drawing on a tap, which a scrolling finger does not cause. */
  const onClick = () => {
    target.activate();
  };
  /**
   * Stops a pencil from scrolling the page and from being read as handwriting by the system.
   * @param event - The touch.
   */
  const onTouch = (event: TouchEvent) => {
    const pencil = [...event.changedTouches].some((touch) => (touch as SafariTouch).touchType === "stylus");
    const finger = event.touches.length === 1 && target.isActive() && getTools().finger;
    if ((pencil || finger || current?.type === "pen") && event.cancelable) event.preventDefault();
  };

  element.addEventListener("pointerdown", onDown);
  element.addEventListener("pointermove", onMove);
  element.addEventListener("pointerup", onEnd);
  element.addEventListener("pointercancel", onEnd);
  element.addEventListener("click", onClick);
  // Browsers ignore preventDefault here unless told beforehand that it may come.
  element.addEventListener("touchstart", onTouch, { passive: false });
  element.addEventListener("touchmove", onTouch, { passive: false });
  return () => {
    element.removeEventListener("pointerdown", onDown);
    element.removeEventListener("pointermove", onMove);
    element.removeEventListener("pointerup", onEnd);
    element.removeEventListener("pointercancel", onEnd);
    element.removeEventListener("click", onClick);
    element.removeEventListener("touchstart", onTouch);
    element.removeEventListener("touchmove", onTouch);
  };
}
