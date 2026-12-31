import { isTauri } from "@tauri-apps/api/core";
import { PanelLeft, SquarePen } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { PageList } from "./components/PageList";
import { PageView } from "./components/PageView";
import { Popup } from "./components/Popup";
import type { DropPlace, Ref, RowActions } from "./components/Row";
import { SearchDialog } from "./components/SearchDialog";
import { Sidebar } from "./components/Sidebar";
import { TrashDialog } from "./components/TrashDialog";
import { ImportDialog } from "./import/ImportDialog";
import { buildSectionTree, listTrash, pagesOf, RECOVERED_ID } from "./model/library";
import type { Assets } from "./store/assets";
import type { Notes } from "./store/notes";
import { BackupDialog } from "./backup/BackupDialog";
import type { Backups } from "./backup/backups";
import type { Sync } from "./sync/sync";
import { SyncDialog } from "./sync/SyncDialog";
import { NARROW, useMedia } from "./web/media";
import { updates } from "./web/offline";

/** What is open, remembered between launches. */
interface View {
  sectionId: string | null;
  pageId: string | null;
  collapsed: string[];
  /** Whether the notebooks are hidden on a wide screen, to have more room for the page. */
  hidden: boolean;
}

/** Where the view is remembered. Each device has its own. */
const VIEW_KEY = "floatnote.view";

/**
 * Reads what was open last time.
 * @returns The view, or an empty one.
 */
function loadView(): View {
  const empty: View = { sectionId: null, pageId: null, collapsed: [], hidden: false };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") };
  } catch {
    return empty;
  }
}

/**
 * Stands in for the backups where there are none.
 * @returns A function that does nothing.
 */
const neverChanges = () => () => {};

/**
 * The app: notebooks, the pages of the open section, and the open page.
 * @param props - Component props.
 * @param props.notes - The user's notes.
 * @param props.assets - Where images are stored.
 * @param props.sync - The connection to the sync server.
 * @param props.backups - The user's backups, or null where there are no folders to save to.
 * @param props.startPage - A page to open instead of the last one.
 * @returns The whole app.
 */
export function App(props: { notes: Notes; assets: Assets; sync: Sync; backups: Backups | null; startPage?: string }) {
  const { notes, assets, sync, backups, startPage } = props;
  const { raw, library, saveError } = useSyncExternalStore(notes.subscribe, notes.getSnapshot);
  const syncState = useSyncExternalStore(sync.subscribe, sync.getSnapshot);
  const backupState = useSyncExternalStore(backups?.subscribe ?? neverChanges, () => backups?.getSnapshot() ?? null);
  const updateReady = useSyncExternalStore(updates.subscribe, updates.ready);
  const narrow = useMedia(NARROW);
  const [view, setView] = useState(() => {
    const start = notes.getSnapshot().library.pages.find((p) => p.id === startPage);
    return start ? { ...loadView(), sectionId: start.sectionId, pageId: start.id } : loadView();
  });
  const [renaming, setRenaming] = useState<Ref | null>(null);
  const [menu, setMenu] = useState<{ item: Ref; rect: { left: number; top: number; bottom: number } } | null>(null);
  const [dialog, setDialog] = useState<"search" | "trash" | "import" | "sync" | "backup" | null>(null);
  /** Whether the notebook panels are open on narrow screens, where they cover the page. */
  const [drawer, setDrawer] = useState(false);

  useEffect(() => localStorage.setItem(VIEW_KEY, JSON.stringify(view)), [view]);

  // What was open may have been deleted, so look it up instead of trusting the ids.
  const section = library.sections.find((s) => s.id === view.sectionId);
  const pages = useMemo(() => (section ? pagesOf(library, section.id) : []), [library, section]);
  const page = pages.find((p) => p.id === view.pageId) ?? pages[0];
  const collapsed = useMemo(() => new Set(view.collapsed), [view.collapsed]);
  const trash = useMemo(() => listTrash(raw), [raw]);
  const closeMenu = useCallback(() => setMenu(null), []);

  /**
   * Opens a page, in whichever section it is.
   * @param pageId - The page.
   */
  const openPage = (pageId: string) => {
    const found = notes.getSnapshot().library.pages.find((p) => p.id === pageId);
    if (found) setView((v) => ({ ...v, sectionId: found.sectionId, pageId }));
    setDialog(null);
    setDrawer(false);
  };

  /**
   * Opens the first section of a notebook.
   * @param notebookId - The notebook.
   */
  const openNotebook = (notebookId: string) => {
    const [first] = buildSectionTree(notes.getSnapshot().library, notebookId);
    // A section group has no pages of its own, so open the first section inside it.
    let node = first;
    while (node && node.pages.length === 0 && node.children[0]) node = node.children[0];
    if (node) setView((v) => ({ ...v, sectionId: node.section.id, pageId: null }));
    setDialog(null);
  };

  /** Creates a notebook, opens it and asks for its name. */
  const newNotebook = () => {
    const created = notes.createNotebook();
    setView((v) => ({ ...v, sectionId: created.sectionId, pageId: created.pageId }));
    setRenaming({ kind: "notebook", id: created.notebookId });
  };

  /** Creates a page in the open section, or a first notebook when there is none. */
  const newPage = () => {
    if (section) openPage(notes.createPage(section.id));
    else if (library.notebooks.length === 0) newNotebook();
  };

  /**
   * Creates a section, opens it and asks for its name.
   * @param notebookId - The notebook.
   * @param parentId - The section to put it in, or null for the top level.
   */
  const newSection = (notebookId: string, parentId: string | null) => {
    const id = notes.createSection(notebookId, parentId);
    setView((v) => ({
      ...v,
      sectionId: id,
      pageId: null,
      // Its container has to be open for the new section to show.
      collapsed: v.collapsed.filter((c) => c !== notebookId && c !== parentId),
    }));
    setRenaming({ kind: "section", id });
  };

  /** Runs the app-wide shortcuts. */
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const action = { k: () => setDialog("search"), n: newPage }[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    action();
  });
  useEffect(() => {
    /**
     * Passes key presses on to the current handler.
     * @param event - The key press.
     */
    const listener = (event: KeyboardEvent) => {
      onKey(event);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  /**
   * Decides whether something can be dropped at a place.
   * @param item - What is dragged.
   * @param target - What it is over.
   * @param place - In front of the target, or into it.
   * @returns Whether that move makes sense.
   */
  const canDrop = (item: Ref, target: Ref, place: DropPlace): boolean => {
    // The recovered notebook is not a real one: notes can leave it but not enter it.
    if (item.id === target.id || item.id === RECOVERED_ID || target.id === RECOVERED_ID) return false;
    if (place === "before") return item.kind === target.kind;
    return (item.kind === "page" && target.kind === "section") || (item.kind === "section" && target.kind !== "page");
  };

  /**
   * Moves something that was dropped.
   * @param item - What was dragged.
   * @param target - What it was dropped on.
   * @param place - In front of the target, or into it.
   */
  const onDrop = (item: Ref, target: Ref, place: DropPlace) => {
    const before = place === "before" ? target.id : null;
    const targetSection = library.sections.find((s) => s.id === target.id);
    const targetPage = library.pages.find((p) => p.id === target.id);
    if (item.kind === "notebook") notes.moveNotebook(item.id, before);
    else if (item.kind === "page") {
      notes.movePage(item.id, targetPage?.sectionId ?? target.id, before);
    } else if (target.kind === "notebook") notes.moveSection(item.id, target.id, null, null);
    else if (targetSection) {
      const parentId = place === "before" ? targetSection.parentId : targetSection.id;
      notes.moveSection(item.id, targetSection.notebookId, parentId, before);
    }
  };

  const actions: RowActions = {
    renaming,
    onRename: (ref, title) => {
      if (title?.trim()) notes.rename(ref.kind, ref.id, title.trim());
      setRenaming(null);
    },
    // Nothing can be done to the recovered notebook itself.
    onMenu: (item, rect) => item.id !== RECOVERED_ID && setMenu({ item, rect }),
    canDrop,
    onDrop,
  };

  /**
   * Lists what can be done with an item.
   * @param item - The item.
   * @returns Labels with what they do.
   */
  const menuItems = ({ kind, id }: Ref): [string, () => void][] => {
    const entries: [string, () => void][] = [];
    const inSection = library.sections.find((s) => s.id === id);
    const thisPage = library.pages.find((p) => p.id === id);
    if (kind === "notebook") entries.push(["New section", () => newSection(id, null)]);
    if (kind === "section" && inSection) {
      entries.push(["New page", () => openPage(notes.createPage(id))]);
      entries.push(["New subsection", () => newSection(inSection.notebookId, id)]);
    }
    entries.push(["Rename", () => setRenaming({ kind, id })]);
    if (thisPage && thisPage.level < 2) entries.push(["Make subpage", () => notes.indentPage(id, 1)]);
    if (thisPage && thisPage.level > 0) entries.push(["Promote subpage", () => notes.indentPage(id, -1)]);
    entries.push(["Move to trash", () => notes.trash(kind, id)]);
    return entries;
  };

  const panelsShown = narrow ? drawer : !view.hidden;
  return (
    <div className={`shell${drawer ? " drawer-open" : ""}${view.hidden ? " panels-hidden" : ""}`}>
      <div className="panels" id="notebooks">
        <Sidebar
          library={library}
          selectedSection={section?.id ?? null}
          collapsed={collapsed}
          trashCount={trash.length}
          canImport={isTauri()}
          sync={syncState}
          backup={backupState}
          actions={actions}
          onToggle={(id) =>
            setView((v) => ({
              ...v,
              collapsed: v.collapsed.includes(id) ? v.collapsed.filter((c) => c !== id) : [...v.collapsed, id],
            }))
          }
          onSelectSection={(id) => setView((v) => ({ ...v, sectionId: id, pageId: null }))}
          onNewNotebook={newNotebook}
          onSearch={() => setDialog("search")}
          onImport={() => setDialog("import")}
          onTrash={() => setDialog("trash")}
          onSync={() => setDialog("sync")}
          onBackup={() => setDialog("backup")}
          onUpdate={updateReady ? updates.install : null}
        />
        {section && (
          <PageList
            section={section}
            pages={pages}
            texts={notes.pageTexts()}
            selectedPage={page?.id ?? null}
            actions={actions}
            onSelect={openPage}
            onNew={newPage}
          />
        )}
      </div>

      <main className="panel page">
        {/* On wide screens app.css leaves only the first icon of this. */}
        <div className="page-bar">
          <button
            className="menu-button"
            title={panelsShown ? "Hide notebooks" : "Show notebooks"}
            aria-label={panelsShown ? "Hide notebooks" : "Show notebooks"}
            aria-expanded={panelsShown}
            aria-controls="notebooks"
            onClick={() => (narrow ? setDrawer(!drawer) : setView((v) => ({ ...v, hidden: !v.hidden })))}
          >
            <PanelLeft size={16} /> <span>{drawer ? "Close" : "Notebooks"}</span>
          </button>
          <button className="quick-button" onClick={() => openPage(notes.quickNote())}>
            <SquarePen size={16} /> Quick note
          </button>
        </div>
        {saveError && (
          <p className="error" role="alert">
            Your latest changes could not be saved on this device: {saveError}
          </p>
        )}
        {page ? (
          <PageView key={page.id} page={page} notes={notes} assets={assets} focusTitle={!page.title && !renaming} />
        ) : (
          <div className="empty">
            <h1>FloatNote</h1>
            {section ? (
              <button onClick={newPage}>New page</button>
            ) : library.notebooks.length === 0 ? (
              <button onClick={newNotebook}>Create your first notebook</button>
            ) : (
              <p className="muted">Choose a section to see its pages.</p>
            )}
          </div>
        )}
      </main>

      {menu && (
        <Popup rect={menu.rect} className="menu" role="menu" label="Options" onClose={closeMenu}>
          {menuItems(menu.item).map(([label, run]) => (
            <button
              key={label}
              role="menuitem"
              onClick={() => {
                setMenu(null);
                run();
              }}
            >
              {label}
            </button>
          ))}
        </Popup>
      )}
      {dialog === "search" && (
        <SearchDialog library={library} texts={notes.pageTexts()} onOpen={openPage} onClose={() => setDialog(null)} />
      )}
      {dialog === "trash" && (
        <TrashDialog
          items={trash}
          onRestore={({ kind, item }) => notes.restore(kind, item.id)}
          onPurge={async (items) => {
            for (const { kind, item } of items) await notes.purge(kind, item.id);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "backup" && backups && (
        <BackupDialog backups={backups} onOpen={openNotebook} onClose={() => setDialog(null)} />
      )}
      {dialog === "sync" && <SyncDialog sync={sync} onClose={() => setDialog(null)} />}
      {dialog === "import" && (
        <ImportDialog notes={notes} assets={assets} onOpen={openNotebook} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
