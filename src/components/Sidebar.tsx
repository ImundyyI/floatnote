import { buildSectionTree, type Library, type SectionNode } from "../model/library";

/**
 * Lists sections with their pages, and subsections indented below them.
 * @param props - Component props.
 * @param props.nodes - The sections to list.
 * @returns The nested list.
 */
function SectionList({ nodes }: { nodes: SectionNode[] }) {
  return (
    <ul className="tree">
      {nodes.map(({ section, children, pages }) => (
        <li key={section.id}>
          <span className="tree-section">{section.title}</span>
          {pages.length > 0 && (
            <ul className="tree">
              {pages.map((page) => (
                <li key={page.id} className="tree-page">{page.title}</li>
              ))}
            </ul>
          )}
          {children.length > 0 && <SectionList nodes={children} />}
        </li>
      ))}
    </ul>
  );
}

/**
 * The notebook panel: every notebook with its sections and pages, and the app version.
 * @param props - Component props.
 * @param props.library - The library to show.
 * @param props.open - Whether the panel is showing on narrow screens, where it covers the page.
 * @returns The panel.
 */
export function Sidebar({ library, open }: { library: Library; open: boolean }) {
  return (
    <nav id="notebooks" className={open ? "panel sidebar open" : "panel sidebar"} aria-label="Notebooks">
      <h2 className="label">Notebooks</h2>
      <div className="sidebar-body">
        {library.notebooks.length === 0 && <p className="muted">No notebooks yet</p>}
        {library.notebooks.map((notebook) => (
          <section key={notebook.id}>
            <h3 className="notebook">{notebook.title}</h3>
            <SectionList nodes={buildSectionTree(library, notebook.id)} />
          </section>
        ))}
      </div>
      <footer className="muted">FloatNote {__APP_VERSION__}</footer>
    </nav>
  );
}
