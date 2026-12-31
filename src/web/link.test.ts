import { beforeEach, expect, it, vi } from "vitest";
import type { Sync } from "../sync/sync";
import { connectOpened, openedCode } from "./link";

const key = "ab".repeat(32);
let installed: boolean;
let connected: string | null;
const connect = vi.fn(async (code: string) => void (connected = code));
const sync = { code: () => connected, connect } as unknown as Sync;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  installed = true;
  connected = null;
  window.matchMedia = () => ({ matches: installed }) as MediaQueryList;
  history.replaceState(null, "", `/#${key}`);
});

it("connects with a scanned code and takes the key out of the address", async () => {
  await connectOpened(sync);
  expect(connect).toHaveBeenCalledExactlyOnceWith(`${location.origin}/#${key}`);
  expect(location.hash).toBe("");
});

it("tries again at the next start when there was no connection", async () => {
  connect.mockRejectedValueOnce(new Error("offline"));
  await expect(connectOpened(sync)).rejects.toThrow("offline");
  await connectOpened(sync);
  expect(connected).toContain(key);
});

it("does not connect a Home Screen app again after the user disconnected it", async () => {
  await connectOpened(sync);
  connected = null;
  history.replaceState(null, "", `/#${key}`);
  await connectOpened(sync);
  expect(connect).toHaveBeenCalledTimes(1);
});

it("ignores anything that is not a sync code", () => {
  history.replaceState(null, "", "/#section");
  expect(openedCode()).toBeNull();
});
