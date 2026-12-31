import { useState, useSyncExternalStore } from "react";
import { encode } from "uqr";
import { Dialog } from "../components/Dialog";
import { openLink } from "../editor/open-link";
import type { Sync, SyncState } from "./sync";

/** Where the README explains how to set up the server. */
const GUIDE = "https://github.com/ImundyyI/floatnote#sync";

/** What each state is called. */
const LABELS: Record<SyncState["status"], string> = {
  off: "Sync is off",
  syncing: "Syncing…",
  synced: "Synced",
  offline: "Offline",
  failed: "Sync problem",
  refused: "Sync stopped",
};

/**
 * Names a state in a word or two.
 * @param state - The state.
 * @returns The name.
 */
export function syncLabel(state: SyncState): string {
  // Exchanges are short and frequent, so only the first one is worth showing.
  if (state.status === "syncing" && state.lastSync) return LABELS.synced;
  return LABELS[state.status];
}

/**
 * A code to scan with a camera.
 * @param props - Component props.
 * @param props.text - What the code says.
 * @returns The picture.
 */
function ScanCode({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 3 });
  const dots = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? `M${x},${y}h1v1h-1z` : [])));
  return (
    <svg className="scan-code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Code to scan" shapeRendering="crispEdges">
      <path d={dots.join("")} />
    </svg>
  );
}

/**
 * Turns sync on or off, and connects further devices.
 * @param props - Component props.
 * @param props.sync - The connection to the sync server.
 * @param props.onClose - Called to close the dialog.
 * @returns The dialog.
 */
export function SyncDialog({ sync, onClose }: { sync: Sync; onClose: () => void }) {
  const state = useSyncExternalStore(sync.subscribe, sync.getSnapshot);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);

  /**
   * Runs something that can fail, one at a time.
   * @param action - What to run.
   */
  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
    setBusy(false);
  };

  const code = sync.code();
  if (!code) {
    return (
      <Dialog title="Sync" className="sync" onClose={onClose}>
        <p>
          Keeps your notes the same on all your devices, through a server in your own free Cloudflare account. The{" "}
          <a
            href={GUIDE}
            onClick={(event) => {
              event.preventDefault();
              openLink(GUIDE);
            }}
          >
            setup guide
          </a>{" "}
          has the steps.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void attempt(() => sync.connect(input));
          }}
        >
          <label>
            Server address, or the sync code from another device
            <input
              required
              spellCheck={false}
              autoCapitalize="off"
              placeholder="https://floatnote.your-name.workers.dev"
              value={input}
              onChange={(event) => setInput(event.target.value)}
            />
          </label>
          <button className="primary" disabled={busy}>
            {busy ? "Connecting…" : "Connect"}
          </button>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog title="Sync" className="sync" onClose={onClose}>
      <p role="status">
        <strong>{syncLabel(state)}</strong>
        {state.lastSync && <span className="muted"> Last at {new Date(state.lastSync).toLocaleTimeString()}</span>}
      </p>
      {state.message && <p className="error">{state.message}</p>}
      {state.status === "offline" && (
        <p className="muted">Your changes are saved on this device and will be sent when there is a connection.</p>
      )}
      <h3>Connect another device</h3>
      <p>
        Scan the code with the camera of an iPhone or iPad. On a computer, open Sync and paste it there. Anyone who has the
        code can read and change your notes.
      </p>
      {showCode && <ScanCode text={code} />}
      {showCode ? (
        <div className="sync-code">
          <input readOnly aria-label="Sync code" value={code} onFocus={(event) => event.target.select()} />
          <button
            className="primary"
            onClick={() => {
              // Where copying is not allowed, the code can still be selected.
              navigator.clipboard?.writeText(code).then(
                () => setCopied(true),
                () => setError("Copying did not work. Select the code and press Ctrl+C."),
              );
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : (
        <button onClick={() => setShowCode(true)}>Show sync code</button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="sync-actions">
        <button disabled={state.status === "syncing"} onClick={() => void sync.syncNow()}>
          Sync now
        </button>
        <button
          className="danger"
          disabled={busy}
          title="Your notes stay on this device and on the server"
          onClick={() => void attempt(() => sync.disconnect())}
        >
          Disconnect this device
        </button>
      </div>
    </Dialog>
  );
}
