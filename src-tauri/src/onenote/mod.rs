//! Imports OneNote notebooks.
//!
//! Accepts a single section (`.one`), a notebook exported by OneNote for Windows (`.onepkg`), or
//! a notebook downloaded from OneDrive (`.zip`). Everything is read in memory.

mod html;
mod ink;
mod math;

use parser::section::Section;
use parser::Parser;
use serde::Serialize;
use std::collections::BTreeMap;
use std::io::{Cursor, Read};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// A notebook ready for the frontend to store.
#[derive(Debug, Serialize)]
pub struct ImportedNotebook {
    /// The notebook's name.
    title: String,
    /// Its top-level sections and section groups.
    sections: Vec<ImportedSection>,
    /// What could not be imported, in words the user can act on.
    problems: Vec<String>,
}

/// A section, or a section group when it has children.
#[derive(Debug, Serialize)]
pub struct ImportedSection {
    /// The section's name.
    title: String,
    /// Its pages, in order.
    pages: Vec<ImportedPage>,
    /// Sections inside this group.
    children: Vec<ImportedSection>,
}

/// One page.
#[derive(Debug, Serialize)]
pub struct ImportedPage {
    /// The page's title.
    title: String,
    /// How far it is indented as a subpage, starting at 0.
    level: i32,
    /// The page's contents, in the HTML that the editor understands. Images are data URLs.
    html: String,
}

/// The files directly inside one folder of a notebook, and its subfolders.
#[derive(Default)]
struct Folder {
    /// File contents by name.
    files: BTreeMap<String, Vec<u8>>,
    /// Subfolders by name.
    folders: BTreeMap<String, Folder>,
}

/// Imports a OneNote file.
pub fn import(file_name: &str, data: &[u8]) -> Result<ImportedNotebook, String> {
    let (stem, extension) = file_name.rsplit_once('.').unwrap_or((file_name, ""));
    let mut root = Folder::default();
    match extension.to_lowercase().as_str() {
        "one" => {
            root.files.insert(file_name.into(), data.to_vec());
        }
        "zip" => read_zip(data, &mut root)
            .map_err(|error| format!("This zip file could not be opened: {error}"))?,
        "onepkg" => read_cab(data, &mut root)
            .map_err(|error| format!("This OneNote package could not be opened: {error}"))?,
        _ => return Err("Choose a .one, .onepkg or .zip file.".into()),
    }

    let mut title = stem.to_string();
    // OneDrive wraps the notebook in a folder of its own name.
    while root.files.is_empty() && root.folders.len() == 1 {
        let (name, folder) = root.folders.pop_first().expect("length was checked");
        title = name;
        root = folder;
    }

    let mut problems = Vec::new();
    let sections = import_folder(&root, &mut problems);
    if sections.is_empty() && problems.is_empty() {
        return Err("No OneNote sections were found in this file.".into());
    }
    Ok(ImportedNotebook {
        title,
        sections,
        problems,
    })
}

/// Files an archive entry under its folder, creating the folders on the way.
fn insert(root: &mut Folder, path: &str, data: Vec<u8>) {
    // Packages made on Windows separate folders with backslashes.
    let mut parts: Vec<&str> = path.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    let Some(name) = parts.pop() else { return };
    let folder = parts.into_iter().fold(root, |folder, part| {
        folder.folders.entry(part.into()).or_default()
    });
    folder.files.insert(name.into(), data);
}

/// Whether an archive entry is part of the notebook, going by its name.
fn is_wanted(path: &str) -> bool {
    let path = path.to_lowercase();
    // The recycle bin holds pages the user deleted.
    !path.contains("onenote_recyclebin") && (path.ends_with(".one") || path.ends_with(".onetoc2"))
}

/// Reads the sections from a zip file.
fn read_zip(data: &[u8], root: &mut Folder) -> Result<(), Box<dyn std::error::Error>> {
    let mut archive = zip::ZipArchive::new(Cursor::new(data))?;
    for index in 0..archive.len() {
        let mut file = archive.by_index(index)?;
        let path = file.name()?.into_owned();
        if file.is_file() && is_wanted(&path) {
            let mut contents = Vec::new();
            file.read_to_end(&mut contents)?;
            insert(root, &path, contents);
        }
    }
    Ok(())
}

/// Reads the sections from a `.onepkg` file, which is a Windows cabinet.
fn read_cab(data: &[u8], root: &mut Folder) -> Result<(), Box<dyn std::error::Error>> {
    let mut cabinet = cab::Cabinet::new(Cursor::new(data))?;
    let paths: Vec<String> = cabinet
        .folder_entries()
        .flat_map(|folder| folder.file_entries())
        .map(|file| file.name().to_string())
        .filter(|path| is_wanted(path))
        .collect();
    for path in paths {
        let mut contents = Vec::new();
        cabinet.read_file(&path)?.read_to_end(&mut contents)?;
        insert(root, &path, contents);
    }
    Ok(())
}

/// Imports every section and section group in a folder, in OneNote's order where it is known.
fn import_folder(folder: &Folder, problems: &mut Vec<String>) -> Vec<ImportedSection> {
    let order: Vec<String> = folder
        .files
        .iter()
        .filter(|(name, _)| name.to_lowercase().ends_with(".onetoc2"))
        // The order is a nicety: without it, sections are listed by name. That is always the case
        // for desktop exports, whose table of contents the parser cannot read.
        .filter_map(|(_, data)| guarded(|| Parser::new().parse_toc_names(data)).ok())
        .flatten()
        .collect();

    let mut found: Vec<(&String, ImportedSection)> = Vec::new();
    for (name, data) in &folder.files {
        if !name.to_lowercase().ends_with(".one") {
            continue;
        }
        let title = &name[..name.len() - ".one".len()];
        match guarded(|| Parser::new().parse_section_from_data(data, name)) {
            Ok(section) => found.push((name, import_section(title, &section, problems))),
            Err(error) => problems.push(format!(
                "Section \"{title}\" could not be read and was skipped: {error}"
            )),
        }
    }
    for (name, child) in &folder.folders {
        let children = import_folder(child, problems);
        if !children.is_empty() {
            let group = ImportedSection {
                title: name.clone(),
                pages: Vec::new(),
                children,
            };
            found.push((name, group));
        }
    }
    let position = |name: &String| order.iter().position(|n| n == name).unwrap_or(usize::MAX);
    found.sort_by_key(|(name, _)| (position(name), name.to_lowercase()));
    found.into_iter().map(|(_, section)| section).collect()
}

/// Converts a parsed section. A page that fails is reported and does not affect the others.
fn import_section(title: &str, section: &Section, problems: &mut Vec<String>) -> ImportedSection {
    let mut pages = Vec::new();
    for page in section.page_series().iter().flat_map(|s| s.pages()) {
        let page_title = page.title_text().unwrap_or_default().trim().to_string();
        let place = format!("\"{page_title}\" in section \"{title}\"");
        let rendered = guarded(|| Ok::<_, String>(html::render_page(page)));
        let html = match rendered {
            Ok((html, skipped)) => {
                problems.extend(skipped.into_iter().map(|what| format!("{place}: {what}")));
                html
            }
            Err(error) => {
                problems.push(format!("{place} was skipped: {error}"));
                continue;
            }
        };
        pages.push(ImportedPage {
            title: page_title,
            // OneNote counts levels from 1.
            level: (page.level() - 1).clamp(0, 2),
            html,
        });
    }
    ImportedSection {
        title: title.into(),
        pages,
        children: Vec::new(),
    }
}

/// Runs a parsing step, turning a panic into an error.
///
/// The parser asserts things that damaged files can violate, and one bad section must not lose
/// the rest of the notebook.
fn guarded<T, E: ToString>(step: impl FnOnce() -> Result<T, E>) -> Result<T, String> {
    match catch_unwind(AssertUnwindSafe(step)) {
        Ok(result) => result.map_err(|error| error.to_string()),
        Err(_) => Err("the file is damaged or uses an unknown format".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// A section downloaded from OneDrive.
    const CLOUD: &[u8] = include_bytes!("../../tests/fixtures/formatting.one");
    /// A table of contents from OneDrive, listing "New Section 1" and "New Section 2".
    const CLOUD_TOC: &[u8] = include_bytes!("../../tests/fixtures/cloud.onetoc2");
    /// A section saved by OneNote 2016, in the desktop format.
    const DESKTOP: &[u8] = include_bytes!("../../tests/fixtures/desktop.one");

    /// Builds a zip file.
    fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    /// Lists section titles, with children in brackets.
    fn titles(sections: &[ImportedSection]) -> String {
        let title = |s: &ImportedSection| match s.children.as_slice() {
            [] => s.title.clone(),
            children => format!("{}({})", s.title, titles(children)),
        };
        sections.iter().map(title).collect::<Vec<_>>().join(",")
    }

    #[test]
    fn imports_cloud_and_desktop_sections() {
        for data in [CLOUD, DESKTOP] {
            let notebook = import("Notes.one", data).unwrap();
            assert_eq!(titles(&notebook.sections), "Notes");
            assert!(!notebook.sections[0].pages.is_empty());
            assert!(notebook.sections[0]
                .pages
                .iter()
                .any(|p| !p.html.is_empty()));
        }
    }

    #[test]
    fn keeps_the_folder_structure_and_name_of_a_zip() {
        let data = zip_of(&[
            ("Uni/Open Notebook.onetoc2", CLOUD_TOC),
            ("Uni/A.one", CLOUD),
            ("Uni/New Section 2.one", CLOUD),
            ("Uni/Maths/Algebra.one", CLOUD),
            ("Uni/OneNote_RecycleBin/Old.one", CLOUD),
        ]);
        let notebook = import("download.zip", &data).unwrap();
        assert_eq!(notebook.title, "Uni");
        // The table of contents lists "New Section 2" but not "A", so it comes first.
        assert_eq!(titles(&notebook.sections), "New Section 2,A,Maths(Algebra)");
    }

    #[test]
    fn reads_onepkg_cabinets() {
        let mut builder = cab::CabinetBuilder::new();
        builder
            .add_folder(cab::CompressionType::MsZip)
            .add_file("Maths\\Algebra.one");
        let mut writer = builder.build(Cursor::new(Vec::new())).unwrap();
        while let Some(mut file) = writer.next_file().unwrap() {
            file.write_all(DESKTOP).unwrap();
        }
        let data = writer.finish().unwrap().into_inner();
        let notebook = import("Uni.onepkg", &data).unwrap();
        assert_eq!(titles(&notebook.sections), "Algebra");
    }

    #[test]
    fn reports_a_damaged_section_and_keeps_the_rest() {
        let data = zip_of(&[("Good.one", CLOUD), ("Bad.one", &CLOUD[..5000])]);
        let notebook = import("Uni.zip", &data).unwrap();
        assert_eq!(titles(&notebook.sections), "Good");
        assert_eq!(notebook.problems.len(), 1);
        assert!(notebook.problems[0].contains("\"Bad\""));
    }

    #[test]
    fn rejects_other_files() {
        assert!(import("notes.docx", b"").is_err());
        assert!(import("empty.zip", &zip_of(&[("a.txt", b"")])).is_err());
    }
}
