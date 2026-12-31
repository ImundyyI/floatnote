/**
 * @file Connects a phone or tablet that opened the server's address from a scanned code. The code
 * carries the key behind the "#", which browsers never send to a server.
 *
 * On an iPhone the app on the Home Screen does not see what Safari stored, except for cookies,
 * which iOS copies when the app is added. So the key travels in one.
 */
import type { Sync } from "../sync/sync";

/** The cookie with the key. */
const COOKIE = "floatnote-key";
/** Remembers that a code was used, because the Home Screen app may start with the same one every time. */
const USED = "floatnote.linked";

/**
 * Tells whether the app runs from the Home Screen instead of in a browser tab.
 * @returns Whether it does.
 */
export function isInstalled(): boolean {
  return (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
}

/**
 * Tells whether this is a browser tab on an iPhone or iPad. Safari there forgets notes after a week
 * without a visit, which the Home Screen app does not.
 * @returns Whether it is.
 */
export function shouldInstall(): boolean {
  return "standalone" in navigator && navigator.maxTouchPoints > 0 && !isInstalled();
}

/**
 * Finds the sync code this app was opened with.
 * @returns The code, or null.
 */
export function openedCode(): string | null {
  const key = /^#([0-9a-f]{64})$/.exec(location.hash)?.[1] ?? new RegExp(`${COOKIE}=([0-9a-f]{64})`).exec(document.cookie)?.[1];
  return key ? `${location.origin}/#${key}` : null;
}

/** Leaves the key for the Home Screen app to find. */
export function leaveCode(): void {
  const key = openedCode()?.split("#")[1];
  if (key) document.cookie = `${COOKIE}=${key}; Path=/; Max-Age=604800; Secure; SameSite=Strict`;
}

/**
 * Connects with the code this app was opened with, if there is one.
 * @param sync - The connection to the sync server.
 */
export async function connectOpened(sync: Sync): Promise<void> {
  const code = openedCode();
  // Someone who disconnected this device does not want it to connect again at the next start.
  if (!code || sync.code() || (isInstalled() && localStorage.getItem(USED))) return;
  // Without a connection this fails, and the next start tries again.
  await sync.connect(code);
  localStorage.setItem(USED, "1");
  document.cookie = `${COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Strict`;
  // Takes the key out of the address bar.
  history.replaceState(null, "", "/");
}
