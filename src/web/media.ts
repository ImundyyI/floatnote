/** @file What kind of screen the app is on. */
import { useSyncExternalStore } from "react";

/** Screens on which the notebooks cover the page instead of standing beside it. app.css repeats this. */
export const NARROW = "(max-width: 700px), (max-width: 1000px) and (pointer: coarse)";

/**
 * Tells whether a media query matches now.
 * @param query - The query.
 * @returns Whether it does.
 */
export function matches(query: string): boolean {
  return window.matchMedia?.(query).matches ?? false;
}

/**
 * Follows a media query in a component.
 * @param query - The query.
 * @returns Whether it matches.
 */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", listener);
      return () => list?.removeEventListener("change", listener);
    },
    () => matches(query),
  );
}

/**
 * Tells whether this is a phone. Its short side is narrow, however it is held.
 * @returns Whether it is.
 */
export function isPhone(): boolean {
  return matches("(pointer: coarse)") && Math.min(screen.width, screen.height) < 600;
}
