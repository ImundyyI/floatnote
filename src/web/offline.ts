/** @file Keeps the web version working offline, and up to date. `scripts/service-worker.js` holds the files. */

/** How often an app that stays open looks for a new version. */
const CHECK_MS = 60 * 60 * 1000;

let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();

/** Tells the interface whether a new version is ready. */
export const updates = {
  /**
   * Follows whether a new version is ready.
   * @param listener - Called when that changes.
   * @returns A function that stops calling it.
   */
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /**
   * Tells whether a new version is ready.
   * @returns Whether it is.
   */
  ready: () => waiting !== null,
  /** Restarts the app with the new version. */
  install: () => {
    if (waiting) void switchTo(waiting);
  },
};

/**
 * Restarts the app with a downloaded version.
 * @param worker - The version.
 */
async function switchTo(worker: ServiceWorker): Promise<void> {
  await new Promise<void>((resolve) => {
    navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
    worker.postMessage("activate");
    // Rather the old version than none.
    setTimeout(resolve, 3000);
  });
  location.reload();
}

/**
 * Switches to a version that was downloaded while the app was last open.
 * @returns Whether the page is about to reload.
 */
export async function startNewest(): Promise<boolean> {
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (!registration?.waiting || !navigator.serviceWorker.controller) return false;
  // Never twice in a row, so that a problem with an update cannot keep the app from opening.
  if (sessionStorage.getItem("floatnote.updated")) return false;
  sessionStorage.setItem("floatnote.updated", "1");
  await switchTo(registration.waiting);
  return true;
}

/** Stores the app on this device and looks for new versions. */
export async function keepOffline(): Promise<void> {
  if (!navigator.serviceWorker) return;
  const registration = await navigator.serviceWorker.register("/sw.js");
  /** Notes a version that is ready. The very first one is already running. */
  const check = () => {
    if (!registration.waiting || !navigator.serviceWorker.controller || waiting) return;
    waiting = registration.waiting;
    listeners.forEach((listener) => listener());
  };
  registration.addEventListener("updatefound", () => {
    registration.installing?.addEventListener("statechange", check);
  });
  check();
  let last = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || Date.now() - last < CHECK_MS) return;
    last = Date.now();
    registration.update().catch(console.warn);
  });
}
