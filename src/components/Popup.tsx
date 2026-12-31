import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Space between a popup and the window's edge. */
const MARGIN = 8;

/**
 * A box that floats below a spot on the page, or above it when there is no room.
 * @param props - Component props.
 * @param props.rect - The spot, in window coordinates.
 * @param props.className - Extra classes.
 * @param props.role - The accessibility role.
 * @param props.label - The accessible name.
 * @param props.onClose - Called on Escape and on a click elsewhere.
 * @param props.children - The contents.
 * @returns The popup.
 */
export function Popup(props: {
  rect: { left: number; top: number; bottom: number };
  className?: string;
  role?: string;
  label: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const { rect, onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: rect.left, top: rect.bottom });

  // Its size is only known once it has been drawn.
  useLayoutEffect(() => {
    const { offsetWidth: width, offsetHeight: height } = box.current!;
    const below = rect.bottom + MARGIN / 2;
    const fitsBelow = below + height + MARGIN <= window.innerHeight;
    setPosition({
      left: Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, fitsBelow ? below : rect.top - height - MARGIN / 2),
    });
  }, [rect.left, rect.top, rect.bottom, props.children]);

  useEffect(() => {
    if (!onClose) return;
    /**
     * Closes on a press outside.
     * @param event - The press.
     */
    const onPress = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) onClose();
    };
    /**
     * Closes on Escape.
     * @param event - The key press.
     */
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div ref={box} className={`popup ${props.className ?? ""}`} role={props.role} aria-label={props.label} style={position}>
      {props.children}
    </div>,
    document.body,
  );
}
