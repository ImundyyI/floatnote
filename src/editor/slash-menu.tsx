/** @file The menu that opens when the user types `/`. */
import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Popup } from "../components/Popup";
import { findSlashCommands, type EditorPrompts, type SlashCommand } from "./commands";

/** What the open menu shows. */
interface MenuState {
  items: SlashCommand[];
  index: number;
  rect: DOMRect;
  choose: (command: SlashCommand) => void;
}

/** Connects the editor, which knows when the menu is open, to the component that draws it. */
export class SlashMenu {
  private state: MenuState | null = null;
  private readonly listeners = new Set<() => void>();
  /** Set by the page editor, which owns the dialogs. */
  prompts: EditorPrompts | null = null;

  /**
   * Calls a function whenever the menu changes.
   * @param listener - The function.
   * @returns A function that stops the calls.
   */
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Gives what the menu shows.
   * @returns The state, or null while it is closed.
   */
  readonly getState = () => this.state;

  /**
   * Changes what the menu shows.
   * @param state - The new state, or null to close it.
   */
  private setState(state: MenuState | null): void {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }

  /**
   * Shows new results after typing.
   * @param props - What the editor reports.
   */
  private readonly show = (props: SuggestionProps<SlashCommand, SlashCommand>): void => {
    const rect = props.clientRect?.();
    if (!rect || props.items.length === 0) this.setState(null);
    else this.setState({ items: props.items, index: 0, rect, choose: (command) => props.command(command) });
  };

  /**
   * Handles a key while the menu is open.
   * @param event - The key press.
   * @returns Whether the menu used the key.
   */
  private readonly onKey = (event: KeyboardEvent): boolean => {
    const { state } = this;
    if (!state) return false;
    const { items, index } = state;
    if (event.key === "ArrowDown") this.setState({ ...state, index: (index + 1) % items.length });
    else if (event.key === "ArrowUp") this.setState({ ...state, index: (index + items.length - 1) % items.length });
    else if (event.key === "Enter" || event.key === "Tab") state.choose(items[index]!);
    else return false;
    return true;
  };

  /** The editor extension that opens and closes this menu. */
  readonly extension = ((menu: SlashMenu) =>
    Extension.create({
      name: "slashMenu",
      addProseMirrorPlugins() {
        return [
          Suggestion<SlashCommand, SlashCommand>({
            editor: this.editor,
            pluginKey: new PluginKey("slashMenu"),
            char: "/",
            items: ({ query }) => findSlashCommands(query),
            // A slash in code is just a slash.
            allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
            command: ({ editor, range, props }) => {
              editor.chain().focus().deleteRange(range).run();
              if (menu.prompts) props.run(editor, menu.prompts);
            },
            render: () => ({
              onStart: menu.show,
              onUpdate: menu.show,
              onExit: () => menu.setState(null),
              onKeyDown: ({ event }) => menu.onKey(event),
            }),
          }),
        ];
      },
    }))(this);
}

/**
 * Draws the menu while it is open.
 * @param props - Component props.
 * @param props.menu - The menu.
 * @returns The menu, or nothing.
 */
export function SlashMenuView({ menu }: { menu: SlashMenu }) {
  const state = useSyncExternalStore(menu.subscribe, menu.getState);
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Newer browsers return a promise here, which must not become the effect's clean-up.
    void selected.current?.scrollIntoView({ block: "nearest" });
  });
  if (!state) return null;
  return (
    <Popup rect={state.rect} className="menu slash-menu" role="listbox" label="Insert">
      {state.items.map((item, i) => (
        <button
          key={item.title}
          ref={i === state.index ? selected : undefined}
          role="option"
          aria-selected={i === state.index}
          // Keeps the cursor in the text, where the command will act.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => state.choose(item)}
        >
          {item.title}
          <kbd>{item.hint}</kbd>
        </button>
      ))}
    </Popup>
  );
}
