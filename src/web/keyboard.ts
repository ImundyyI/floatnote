/** Keeps the app above the on-screen keyboard. Safari lays the keyboard over the page instead of making room for it. */
export function makeRoomForKeyboard(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  /** Makes the app as high as the part that is not covered. */
  const fit = () => {
    // Zooming in also makes the visible part smaller, and should not squeeze the app.
    if (viewport.scale > 1.01) return;
    document.documentElement.style.setProperty("--app-height", `${viewport.height}px`);
    // Safari has moved the page up to show the cursor, which is no longer needed.
    window.scrollTo(0, 0);
  };
  viewport.addEventListener("resize", fit);
}
