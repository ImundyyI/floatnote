import { useState } from "react";
import { openedCode } from "./link";

/**
 * Explains how to put the app on the Home Screen, shown in Safari on an iPhone or iPad.
 * @param props - Component props.
 * @param props.onContinue - Called to use the app in the browser instead.
 * @returns The explanation.
 */
export function InstallView({ onContinue }: { onContinue: () => void }) {
  const [copied, setCopied] = useState(false);
  const code = openedCode();
  return (
    <main className="install panel">
      <img src="/apple-touch-icon.png" alt="" />
      <h1>Add FloatNote to your Home Screen</h1>
      <ol>
        <li>
          Press <strong>Share</strong> in Safari. On some versions it is behind the <strong>…</strong> button.
        </li>
        <li>
          Choose <strong>Add to Home Screen</strong>, and leave <strong>Open as Web App</strong> on.
        </li>
        <li>Open FloatNote from the Home Screen. {code && "It connects to your notes by itself."}</li>
      </ol>
      {code ? (
        <p className="muted">
          If it does not connect, copy the sync code here and paste it under Sync in the app.{" "}
          <button onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))}>
            {copied ? "Copied" : "Copy sync code"}
          </button>
        </p>
      ) : (
        <p className="muted">To see your notes, open Sync on your computer and scan the code there with the camera.</p>
      )}
      <button onClick={onContinue}>Use it in the browser instead</button>
      <p className="muted">Safari can delete what is stored there after a week without a visit.</p>
    </main>
  );
}
