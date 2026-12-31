import { Plus } from "lucide-react";
import type { Page, Section } from "../model/library";
import { Row, type RowActions } from "./Row";

/**
 * The pages of the open section, with subpages indented.
 * @param props - Component props.
 * @param props.section - The open section.
 * @param props.pages - Its pages, in order.
 * @param props.texts - The text of every page, which names untitled ones.
 * @param props.selectedPage - The open page.
 * @param props.actions - What rows have in common.
 * @param props.onSelect - Called with the page the user chooses.
 * @param props.onNew - Called to add a page.
 * @returns The panel.
 */
export function PageList(props: {
  section: Section;
  pages: Page[];
  texts: ReadonlyMap<string, string>;
  selectedPage: string | null;
  actions: RowActions;
  onSelect: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <nav className="panel page-list" aria-label="Pages">
      <header>
        <h2 className="label">{props.section.title}</h2>
        <button className="tool" title="New page (Ctrl+N)" aria-label="New page" onClick={props.onNew}>
          <Plus size={16} />
        </button>
      </header>
      <div className="list">
        {props.pages.length === 0 && <p className="muted">No pages yet</p>}
        {props.pages.map((page) => (
          <Row
            key={page.id}
            item={{ kind: "page", id: page.id }}
            title={page.title}
            placeholder={props.texts.get(page.id)?.slice(0, 60)}
            depth={page.level}
            selected={page.id === props.selectedPage}
            actions={props.actions}
            onSelect={() => props.onSelect(page.id)}
          />
        ))}
      </div>
    </nav>
  );
}
