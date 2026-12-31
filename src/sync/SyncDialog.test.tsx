import "fake-indexeddb/auto";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Storage } from "../store/storage";
import { encodeResponse } from "./protocol";
import { parseSyncCode, Sync } from "./sync";
import { SyncDialog } from "./SyncDialog";

const KEY = "ab".repeat(32);

afterEach(() => vi.unstubAllGlobals());

/** Shows the dialog on a new device. */
const show = async (name: string) => {
  const sync = new Sync(await Storage.open(name), { fetchImages: false });
  render(<SyncDialog sync={sync} onClose={() => {}} />);
  return sync;
};
const connect = (input: string) => {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: input } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
};

it("reads addresses and sync codes", () => {
  expect(parseSyncCode(" floatnote.me.workers.dev/ ")).toEqual({ url: "https://floatnote.me.workers.dev", key: null });
  expect(parseSyncCode(`https://a.dev/#${KEY}`)).toEqual({ url: "https://a.dev", key: KEY });
  expect(() => parseSyncCode("http://a.dev")).toThrow("https://");
  expect(() => parseSyncCode("not an address")).toThrow("not a web address");
});

it("connects, shows the code for other devices, and disconnects", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/claim")
        ? new Response(null, { status: 204 })
        : new Response(encodeResponse({ cursor: 0, more: false, changes: [] })),
    ),
  );
  vi.stubGlobal("WebSocket", class { close() {} });
  await show("dialog-1");
  connect(`https://a.dev/#${KEY}`);
  expect(await screen.findByText("Synced")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Show sync code" }));
  expect(screen.getByLabelText("Sync code")).toHaveValue(`https://a.dev/#${KEY}`);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect this device" }));
  expect(await screen.findByRole("button", { name: "Connect" })).toBeEnabled();
});

it("says so when the address is some other website", async () => {
  vi.stubGlobal("fetch", async () => new Response("<html>"));
  const sync = await show("dialog-2");
  connect("example.com");
  expect(await screen.findByRole("alert")).toHaveTextContent("not a FloatNote sync server");
  expect(sync.code()).toBeNull();
});
