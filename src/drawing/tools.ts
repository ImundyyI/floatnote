/** @file The pen the user has in hand. It is the same for all drawings, and remembered on this device. */
import { useSyncExternalStore } from "react";
import { INK } from "./strokes";

/** The current pen. */
export interface Tools {
  tool: "pen" | "highlighter" | "eraser";
  penColor: string;
  penSize: number;
  highlighterColor: string;
  /** Whether fingers draw. Otherwise they scroll, and only a pen or a mouse draws. */
  finger: boolean;
  /** Whether a pen was ever used on this device. */
  penSeen: boolean;
}

/** Where the pen is remembered. */
const KEY = "floatnote.pen";

let tools: Tools = {
  tool: "pen",
  penColor: INK,
  penSize: 4,
  highlighterColor: "#e0af68",
  finger: true,
  penSeen: false,
};
try {
  tools = { ...tools, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
} catch {
  // Keeps the defaults.
}
const listeners = new Set<() => void>();

/**
 * Gives the current pen.
 * @returns The same object until something changes.
 */
export const getTools = (): Tools => tools;

/**
 * Changes the pen.
 * @param change - The parts that change.
 */
export function setTools(change: Partial<Tools>): void {
  tools = { ...tools, ...change };
  localStorage.setItem(KEY, JSON.stringify(tools));
  listeners.forEach((listener) => listener());
}

/** Notes that this device has a pen. From then on fingers scroll, until the user says otherwise. */
export function sawPen(): void {
  if (!tools.penSeen) setTools({ penSeen: true, finger: false });
}

/**
 * Follows the pen in a component.
 * @returns The current pen.
 */
export function useTools(): Tools {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getTools);
}
