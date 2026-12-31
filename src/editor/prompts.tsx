/** @file The small dialogs for equations and links. */
import katex from "katex";
import { useMemo, useState } from "react";
import { Popup } from "../components/Popup";
import { katexOptions } from "./extensions";

/** Where a dialog appears. */
type Rect = { left: number; top: number; bottom: number };

/**
 * Asks for an equation, with a live preview.
 * @param props - Component props.
 * @param props.rect - Where to appear.
 * @param props.latex - The equation to start from.
 * @param props.block - Whether the equation is on its own line.
 * @param props.onSave - Called with the equation, which is empty when it should be removed.
 * @param props.onClose - Called when the user cancels.
 * @returns The dialog.
 */
export function MathPrompt(props: {
  rect: Rect;
  latex: string;
  block: boolean;
  onSave: (latex: string) => void;
  onClose: () => void;
}) {
  const [latex, setLatex] = useState(props.latex);
  // KaTeX escapes what it is given, so its output is safe to insert.
  const preview = useMemo(
    () => ({ __html: katex.renderToString(latex, { ...katexOptions, displayMode: props.block }) }),
    [latex, props.block],
  );
  return (
    <Popup rect={props.rect} className="prompt" role="dialog" label="Equation" onClose={props.onClose}>
      <textarea
        autoFocus
        aria-label="LaTeX"
        placeholder="LaTeX, such as \frac{a}{b}"
        spellCheck={false}
        value={latex}
        // Goes on from the end of the equation, not from its start.
        onFocus={(event) => event.target.setSelectionRange(latex.length, latex.length)}
        onChange={(event) => setLatex(event.target.value)}
        onKeyDown={(event) => {
          // Shift+Enter starts a new line, for long equations.
          if (event.key !== "Enter" || event.shiftKey) return;
          event.preventDefault();
          props.onSave(latex.trim());
        }}
      />
      <div className="math-preview" dangerouslySetInnerHTML={preview} />
      <button className="primary" onClick={() => props.onSave(latex.trim())}>
        Done
      </button>
    </Popup>
  );
}

/**
 * Asks for a link's address.
 * @param props - Component props.
 * @param props.rect - Where to appear.
 * @param props.url - The address to start from.
 * @param props.onSave - Called with the address, which is empty when the link should be removed.
 * @param props.onClose - Called when the user cancels.
 * @returns The dialog.
 */
export function LinkPrompt(props: { rect: Rect; url: string; onSave: (url: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState(props.url);
  return (
    <Popup rect={props.rect} className="prompt" role="dialog" label="Link" onClose={props.onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          props.onSave(normaliseUrl(url));
        }}
      >
        <input autoFocus aria-label="Address" placeholder="example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="primary">Done</button>
      </form>
    </Popup>
  );
}

/**
 * Completes an address typed without `https://`.
 * @param url - What the user typed.
 * @returns A full address, or an empty string.
 */
export function normaliseUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || /^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  return trimmed.includes("@") && !trimmed.includes("/") ? `mailto:${trimmed}` : `https://${trimmed}`;
}
