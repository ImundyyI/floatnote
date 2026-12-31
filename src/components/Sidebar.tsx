import { Archive, ArchiveX, Book, Cloud, CloudAlert, CloudOff, FileInput, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { buildSectionTree, type Library, type SectionNode } from "../model/library";
import { backupLabel } from "../backup/BackupDialog";
import type { BackupState } from "../backup/backups";
import { syncLabel } from "../sync/SyncDialog";
import type { SyncState } from "../sync/sync";
import { Row, type RowActions } from "./Row";

/** What the sidebar can do. */
export interface SidebarProps {
  library: Library;
  selectedSection: string | null;
  /** Ids of notebooks and sections whose contents are hidden. */
  collapsed: ReadonlySet<string>;
  trashCount: number;
  /** Whether this device can read OneNote files. */
  canImport: boolean;
  sync: SyncState;
  /** Missing where there are no folders to save to, as on a phone. */
  backup: BackupState | null;
  actions: RowActions;
  onToggle: (id: string) => void;
  onSelectSection: (id: string) => void;
  onNewNotebook: () => void;
  onSearch: () => void;
  onImport: () => void;
  onTrash: () => void;
  onSync: () => void;
  onBackup: () => void;
  /** Restarts with a new version, when one is ready. */
  onUpdate: (() => void) | null;
}

/**
 * Lists sections, and subsections indented below them.
 * @param props - Component props.
 * @param props.nodes - The sections to list.
 * @param props.depth - How far to indent them.
 * @param props.sidebar - The sidebar's props.
 * @returns The rows.
 */
function Sections({ nodes, depth, sidebar }: { nodes: SectionNode[]; depth: number; sidebar: SidebarProps }) {
  return nodes.map(({ section, children }) => {
    const expanded = children.length > 0 ? !sidebar.collapsed.has(section.id) : undefined;
    return (
      <div key={section.id}>
        <Row
          item={{ kind: "section", id: section.id }}
          title={section.title}
          depth={depth}
          selected={section.id === sidebar.selectedSection}
          expanded={expanded}
          actions={sidebar.actions}
          onToggle={() => sidebar.onToggle(section.id)}
          onSelect={() => sidebar.onSelectSection(section.id)}
        />
        {expanded && <Sections nodes={children} depth={depth + 1} sidebar={sidebar} />}
      </div>
    );
  });
}

/**
 * The notebook panel: every notebook with its sections, and buttons for the whole app.
 * @param props - Component props, see {@link SidebarProps}.
 * @returns The panel.
 */
export function Sidebar(props: SidebarProps) {
  const { library, sync, backup } = props;
  const BackupIcon = backup?.folder && !backup.error ? Archive : ArchiveX;
  const SyncIcon = { failed: CloudAlert, refused: CloudAlert, offline: CloudOff, off: CloudOff }[sync.status as string] ?? Cloud;
  return (
    <nav className="panel sidebar" aria-label="Notebooks">
      <button className="search-button" onClick={props.onSearch}>
        <Search size={14} /> Search <kbd>Ctrl K</kbd>
      </button>
      <header>
        <h2 className="label">Notebooks</h2>
        <button className="tool" title="New notebook" aria-label="New notebook" onClick={props.onNewNotebook}>
          <Plus size={16} />
        </button>
      </header>
      <div className="list">
        {library.notebooks.length === 0 && <p className="muted">No notebooks yet</p>}
        {library.notebooks.map((notebook) => {
          const expanded = !props.collapsed.has(notebook.id);
          return (
            <div key={notebook.id}>
              <Row
                item={{ kind: "notebook", id: notebook.id }}
                title={notebook.title}
                depth={0}
                selected={false}
                expanded={expanded}
                icon={<Book size={14} />}
                actions={props.actions}
                onToggle={() => props.onToggle(notebook.id)}
                onSelect={() => props.onToggle(notebook.id)}
              />
              {expanded && <Sections nodes={buildSectionTree(library, notebook.id)} depth={1} sidebar={props} />}
            </div>
          );
        })}
      </div>
      <footer>
        <button className="footer-button" onClick={props.onSync}>
          <SyncIcon size={14} /> {syncLabel(sync)}
        </button>
        {backup && (
          <button className="footer-button" onClick={props.onBackup}>
            <BackupIcon size={14} /> {backupLabel(backup)}
          </button>
        )}
        {props.canImport && (
          <button className="footer-button" onClick={props.onImport}>
            <FileInput size={14} /> Import from OneNote
          </button>
        )}
        <button className="footer-button" onClick={props.onTrash}>
          <Trash2 size={14} /> Trash{props.trashCount > 0 && ` (${props.trashCount})`}
        </button>
        {props.onUpdate && (
          <button className="footer-button" onClick={props.onUpdate}>
            <RefreshCw size={14} /> Restart to update
          </button>
        )}
        <span className="muted version">FloatNote {__APP_VERSION__}</span>
      </footer>
    </nav>
  );
}
