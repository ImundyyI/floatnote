import { ChevronRight, Ellipsis } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Kind } from "../model/library";

/** Identifies a notebook, section or page. */
export interface Ref {
  kind: Kind;
  id: string;
}

/** Where on a row something is dropped: in front of it, or into it. */
export type DropPlace = "before" | "into";

/** What is being dragged. The browser only reveals drag data on drop, which is too late here. */
let dragged: Ref | null = null;

/** Everything rows share, whichever list they are in. */
export interface RowActions {
  /** The item being renamed, if any. */
  renaming: Ref | null;
  /** Finishes renaming, with null when it was cancelled. */
  onRename: (ref: Ref, title: string | null) => void;
  /** Opens the menu of an item at a spot on screen. */
  onMenu: (ref: Ref, rect: { left: number; top: number; bottom: number }) => void;
  /** Whether an item may be dropped at a place. */
  canDrop: (item: Ref, target: Ref, place: DropPlace) => boolean;
  /** Moves a dropped item. */
  onDrop: (item: Ref, target: Ref, place: DropPlace) => void;
}

/**
 * One line in the notebook tree or the page list. It can be chosen, renamed, dragged and dropped
 * on, and has a menu.
 * @param props - Component props.
 * @param props.item - What it stands for.
 * @param props.title - Its title.
 * @param props.placeholder - What to show when it has no title.
 * @param props.depth - How far to indent it.
 * @param props.selected - Whether it is open.
 * @param props.expanded - Whether its contents show, or undefined when there are none.
 * @param props.icon - An icon in front of the title.
 * @param props.actions - What rows have in common.
 * @param props.onToggle - Called to show or hide its contents.
 * @param props.onSelect - Called when it is chosen.
 * @returns The row.
 */
export function Row(props: {
  item: Ref;
  title: string;
  placeholder?: string;
  depth: number;
  selected: boolean;
  expanded?: boolean;
  icon?: ReactNode;
  actions: RowActions;
  onToggle?: () => void;
  onSelect: () => void;
}) {
  const { item, title, actions } = props;
  const [drop, setDrop] = useState<DropPlace | null>(null);
  const label = title || props.placeholder || "Untitled page";
  const renaming = actions.renaming?.kind === item.kind && actions.renaming.id === item.id;

  /**
   * Finds where a drag would drop: the top third of a row means in front of it.
   * @param event - The drag.
   * @returns The place, or null when the item cannot go there.
   */
  const placeOf = (event: React.DragEvent): DropPlace | null => {
    if (!dragged) return null;
    const { top, height } = event.currentTarget.getBoundingClientRect();
    const places: DropPlace[] = event.clientY < top + height / 3 ? ["before", "into"] : ["into", "before"];
    const from = dragged;
    return places.find((place) => actions.canDrop(from, item, place)) ?? null;
  };

  return (
    <div
      className={["row", `row-${item.kind}`, props.selected && "selected", drop && `drop-${drop}`].filter(Boolean).join(" ")}
      style={{ paddingLeft: 6 + props.depth * 14 }}
      draggable={!renaming}
      onDragStart={(event) => {
        dragged = item;
        event.dataTransfer.effectAllowed = "move";
        // Some browsers only start a drag that carries data.
        event.dataTransfer.setData("text/plain", label);
      }}
      onDragEnd={() => {
        dragged = null;
      }}
      onDragOver={(event) => {
        const place = placeOf(event);
        if (place) event.preventDefault();
        setDrop(place);
      }}
      onDragLeave={() => setDrop(null)}
      onDrop={(event) => {
        event.preventDefault();
        const place = placeOf(event);
        if (dragged && place) actions.onDrop(dragged, item, place);
        setDrop(null);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        actions.onMenu(item, { left: event.clientX, top: event.clientY, bottom: event.clientY });
      }}
    >
      {props.onToggle ? (
        <button
          className="toggle"
          aria-label={props.expanded ? `Collapse ${label}` : `Expand ${label}`}
          aria-expanded={props.expanded}
          // Keeps its space, so that titles line up.
          style={{ visibility: props.expanded === undefined ? "hidden" : undefined }}
          onClick={props.onToggle}
        >
          <ChevronRight size={14} />
        </button>
      ) : null}
      {props.icon}
      {renaming ? (
        <input
          autoFocus
          aria-label="New name"
          defaultValue={title}
          onFocus={(event) => event.target.select()}
          onBlur={(event) => actions.onRename(item, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") actions.onRename(item, event.currentTarget.value);
            if (event.key === "Escape") actions.onRename(item, null);
          }}
        />
      ) : (
        <button
          className="row-title"
          aria-current={props.selected ? "true" : undefined}
          onClick={props.onSelect}
          title={label}
        >
          {label}
        </button>
      )}
      <button
        className="row-menu"
        aria-label={`Options for ${label}`}
        onClick={(event) => actions.onMenu(item, event.currentTarget.getBoundingClientRect())}
      >
        <Ellipsis size={14} />
      </button>
    </div>
  );
}
