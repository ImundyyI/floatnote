import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { Eraser, Hand, Highlighter, Pen, Redo2, Trash2, Undo2, type LucideIcon } from "lucide-react";
import { memo, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type * as Y from "yjs";
import { takeNewDrawing } from "./extension";
import { watchPen, type ScreenPoint } from "./pointer";
import {
  DRAWING_WIDTH, drawingHeight, drawStroke, encodeStroke, INK, strokePath, strokesOf, touches,
  type DrawnStroke, type Stroke,
} from "./strokes";
import { getTools, setTools, useTools } from "./tools";
import { pauseTyping } from "./typing";

/** Marks changes made with the pen, so that undo covers them. */
const FROM_PEN = "floatnote-pen";
/** Pen colours. The first follows the theme's text. */
const PEN_COLORS = [INK, "#7aa2f7", "#9ece6a", "#e0af68", "#f7768e", "#bb9af7"];
/** Highlighter colours. */
const HIGHLIGHTER_COLORS = ["#e0af68", "#9ece6a", "#7dcfff", "#f7768e"];
/** Pen widths with their names. */
const SIZES = [
  { size: 2.5, label: "Thin" },
  { size: 4, label: "Medium" },
  { size: 8, label: "Thick" },
];
/** What can be pressed without putting the pen away: its tools, and undo and redo above the page. */
const KEEPS_PEN = '.drawing-tools, .toolbar [aria-label^="Undo"], .toolbar [aria-label^="Redo"]';
/** The highlighter's width. */
const HIGHLIGHTER_SIZE = 20;
/** The eraser's radius. */
const ERASER_RADIUS = 8;

/**
 * Turns a stored colour into one the browser knows.
 * @param color - The stored colour.
 * @returns The CSS colour.
 */
const css = (color: string) => (color === INK ? "var(--text)" : color);

/** One finished stroke. It never changes, so it is only drawn once. */
const StrokePath = memo(function StrokePath({ stroke }: { stroke: DrawnStroke }) {
  return <path d={stroke.path} fill={css(stroke.color)} className={stroke.tool} />;
});

/**
 * A drawing on a page.
 * @param props - What the editor passes to every block, see TipTap's documentation.
 * @returns The drawing.
 */
export function DrawingView({ node, editor, extension, selected, deleteNode }: NodeViewProps) {
  const doc = extension.options.doc as Y.Doc;
  const id = node.attrs.id as string;
  const array = useMemo(() => strokesOf(doc, id), [doc, id]);
  const { finger } = useTools();
  const [version, changed] = useReducer((count: number) => count + 1, 0);
  const [active, setActive] = useState(() => takeNewDrawing(id));
  const [erased, setErased] = useState<ReadonlySet<number>>(new Set());
  const wrapper = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const preview = useRef<SVGPathElement>(null);
  /** The stroke being drawn, or the strokes being erased. */
  const current = useRef<{ stroke: Stroke } | { erased: Set<number> } | null>(null);
  const frame = useRef(0);
  /** Lets the user type on the page again. Set while the drawing is being worked on. */
  const resumeTyping = useRef<(() => void) | null>(null);

  useEffect(() => {
    array.observe(changed);
    return () => array.unobserve(changed);
  }, [array]);
  const strokes = useMemo(
    () => array.toArray().flatMap((data) => drawStroke(data) ?? []),
    // The list is the same object after a change, so the version tells them apart.
    [array, version],
  );
  const height = drawingHeight(strokes);

  /**
   * Changes the drawing in one step that can be undone.
   * @param edit - The change.
   */
  const change = (edit: () => void) => {
    const manager = yUndoPluginKey.getState(editor.state)?.undoManager as Y.UndoManager | undefined;
    manager?.addToScope(array);
    manager?.trackedOrigins.add(FROM_PEN);
    manager?.stopCapturing();
    doc.transact(edit, FROM_PEN);
    manager?.stopCapturing();
    // Lets the undo buttons above the page know.
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
  };

  /**
   * Converts a point on screen to drawing units.
   * @param point - The point.
   * @returns The converted point.
   */
  const toDrawing = ([x, y, pressure]: ScreenPoint): Stroke["points"][number] => {
    const box = svg.current!.getBoundingClientRect();
    const scale = DRAWING_WIDTH / box.width;
    return [(x - box.left) * scale, (y - box.top) * scale, pressure];
  };
  /**
   * Erases the strokes under some points. They only go for good when the pen is lifted.
   * @param gone - The keys of strokes erased so far.
   * @param points - The points.
   */
  const erase = (gone: Set<number>, points: Stroke["points"]) => {
    const before = gone.size;
    for (const [x, y] of points) for (const s of strokes) if (touches(s, [x, y], ERASER_RADIUS)) gone.add(s.key);
    if (gone.size !== before) setErased(new Set(gone));
  };
  /** Shows the stroke being drawn, without going through React for every movement. */
  const showCurrent = () => {
    frame.current = 0;
    const stroke = current.current && "stroke" in current.current ? current.current.stroke : null;
    if (!preview.current) return;
    preview.current.setAttribute("d", stroke ? strokePath(stroke, false) : "");
    preview.current.setAttribute("class", stroke?.tool ?? "");
    preview.current.style.fill = stroke ? css(stroke.color) : "";
  };

  const activate = useEffectEvent(() => {
    // Puts the on-screen keyboard away.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // Now rather than after rendering, or the system could still type the first stroke.
    resumeTyping.current ??= pauseTyping(editor);
    setActive(true);
  });
  const deactivate = useEffectEvent(() => {
    // Also right away, so that the press that got here can already put the cursor in the text.
    resumeTyping.current?.();
    resumeTyping.current = null;
    setActive(false);
  });
  const isActive = useEffectEvent(() => active);
  const start = useEffectEvent((point: ScreenPoint, eraserEnd: boolean) => {
    const { tool, penColor, penSize, highlighterColor } = getTools();
    if (tool === "eraser" || eraserEnd) {
      const gone = new Set<number>();
      current.current = { erased: gone };
      erase(gone, [toDrawing(point)]);
      return;
    }
    const pen = tool === "pen";
    const [color, size] = pen ? [penColor, penSize] : [highlighterColor, HIGHLIGHTER_SIZE];
    current.current = { stroke: { tool, color, size, points: [toDrawing(point)] } };
    showCurrent();
  });
  const move = useEffectEvent((points: ScreenPoint[]) => {
    const now = current.current;
    if (!now) return;
    if ("erased" in now) return erase(now.erased, points.map(toDrawing));
    now.stroke.points.push(...points.map(toDrawing));
    frame.current ||= requestAnimationFrame(showCurrent);
  });
  const end = useEffectEvent((keep: boolean) => {
    const now = current.current;
    current.current = null;
    if (now && "stroke" in now) {
      if (keep) change(() => array.push([encodeStroke(now.stroke)]));
      showCurrent();
    } else if (now) {
      if (keep && now.erased.size > 0) {
        change(() => {
          // From the end, so that the positions of the others stay right.
          for (let i = array.length - 1; i >= 0; i--) {
            const stroke = drawStroke(array.get(i));
            if (stroke && now.erased.has(stroke.key)) array.delete(i);
          }
        });
      }
      setErased(new Set());
    }
  });

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const stop = watchPen(element, {
      isActive: () => isActive(),
      activate: () => activate(),
      start: (point, eraserEnd) => start(point, eraserEnd),
      move: (points) => move(points),
      end: (keep) => end(keep),
    });
    return () => {
      stop();
      cancelAnimationFrame(frame.current);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    // A new drawing is active without having been pressed.
    resumeTyping.current ??= pauseTyping(editor);
    /**
     * Puts the pen away when the user goes on elsewhere on the page.
     * @param event - The press.
     */
    const onPress = (event: PointerEvent) => {
      // A palm that comes down beside the drawing during a stroke.
      if (current.current && event.pointerType === "touch") return;
      const at = event.target as Element;
      if (!wrapper.current?.contains(at) && !at.closest(KEEPS_PEN)) deactivate();
    };
    /**
     * Runs the undo shortcuts, which the editor only handles while the cursor is in the text.
     * @param event - The key press.
     */
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") deactivate();
      const key = event.key.toLowerCase();
      if (editor.isFocused || !(event.ctrlKey || event.metaKey) || !["z", "y"].includes(key)) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) editor.commands.redo();
      else editor.commands.undo();
    };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey);
      // The drawing may have been deleted while it was being worked on.
      resumeTyping.current?.();
      resumeTyping.current = null;
    };
  }, [active, editor]);

  const page = editor.view.dom.closest(".page");
  return (
    <NodeViewWrapper
      ref={wrapper}
      className={`drawing${active ? " active" : ""}${selected ? " selected" : ""}`}
      contentEditable={false}
    >
      <svg
        ref={svg}
        viewBox={`0 0 ${DRAWING_WIDTH} ${height}`}
        role="img"
        aria-label="Drawing"
        // Otherwise app.css lets fingers scroll the page.
        style={active && finger ? { touchAction: "none" } : undefined}
      >
        {strokes.map((stroke) => !erased.has(stroke.key) && <StrokePath key={stroke.key} stroke={stroke} />)}
        <path ref={preview} />
        {strokes.length === 0 && !active && (
          <text x={DRAWING_WIDTH / 2} y={height / 2} textAnchor="middle">
            Tap to draw
          </text>
        )}
      </svg>
      {active && page && createPortal(<DrawingTools editor={editor} onDelete={deleteNode} />, page)}
    </NodeViewWrapper>
  );
}

/**
 * One button of the pen tools.
 * @param props - Component props.
 * @param props.icon - Its icon.
 * @param props.label - What it does.
 * @param props.pressed - Whether it is on.
 * @param props.onClick - Called when it is pressed.
 * @returns The button.
 */
function PenButton(props: { icon: LucideIcon; label: string; pressed?: boolean; onClick: () => void }) {
  return (
    <button className="tool" title={props.label} aria-label={props.label} aria-pressed={props.pressed} onClick={props.onClick}>
      <props.icon size={18} />
    </button>
  );
}

/**
 * The pen, highlighter and eraser, with their colours and widths.
 * @param props - Component props.
 * @param props.editor - The page's editor.
 * @param props.onDelete - Called to delete the drawing.
 * @returns The tools.
 */
function DrawingTools({ editor, onDelete }: { editor: NodeViewProps["editor"]; onDelete: () => void }) {
  const { tool, penColor, penSize, highlighterColor, finger } = useTools();
  const colors = tool === "pen" ? PEN_COLORS : tool === "highlighter" ? HIGHLIGHTER_COLORS : [];
  const chosen = tool === "pen" ? penColor : highlighterColor;
  return (
    <div className="drawing-tools" role="toolbar" aria-label="Drawing">
      <PenButton icon={Pen} label="Pen" pressed={tool === "pen"} onClick={() => setTools({ tool: "pen" })} />
      <PenButton
        icon={Highlighter}
        label="Highlighter"
        pressed={tool === "highlighter"}
        onClick={() => setTools({ tool: "highlighter" })}
      />
      <PenButton icon={Eraser} label="Eraser" pressed={tool === "eraser"} onClick={() => setTools({ tool: "eraser" })} />
      {colors.length > 0 && <span className="separator" />}
      {colors.map((color) => (
        <button
          key={color}
          className="swatch"
          aria-label={color === INK ? "Text colour" : color}
          aria-pressed={color === chosen}
          style={{ color: css(color) }}
          onClick={() => setTools(tool === "pen" ? { penColor: color } : { highlighterColor: color })}
        />
      ))}
      {tool === "pen" && (
        <>
          <span className="separator" />
          {SIZES.map(({ size, label }) => (
            <button
              key={size}
              className="tool"
              title={label}
              aria-label={label}
              aria-pressed={size === penSize}
              onClick={() => setTools({ penSize: size })}
            >
              <span className="dot" style={{ height: size * 1.6, width: size * 1.6 }} />
            </button>
          ))}
        </>
      )}
      <span className="separator" />
      <PenButton icon={Undo2} label="Undo" onClick={() => editor.commands.undo()} />
      <PenButton icon={Redo2} label="Redo" onClick={() => editor.commands.redo()} />
      <PenButton
        icon={Hand}
        label={finger ? "Fingers draw. Press to scroll with them instead." : "Fingers scroll. Press to draw with them."}
        pressed={finger}
        onClick={() => setTools({ finger: !finger })}
      />
      <PenButton icon={Trash2} label="Delete drawing" onClick={onDelete} />
    </div>
  );
}
