//! Keeps backups in a folder the user chose. The frontend makes the files and this stores them.
//!
//! The frontend never names a path, only a file inside that folder, and only with a name that a
//! backup can have. So nothing else on the computer can be read or changed through here.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// The folder made inside the one the user picks, so that backups stay together.
const FOLDER: &str = "FloatNote backups";
/// The folder for pictures inside it. All backups share these, since a picture never changes.
const IMAGES: &str = "images";

/// What a file in the backup folder is.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// One backup of all notes.
    Backup,
    /// A picture.
    Image,
}

/// The files in the backup folder.
#[derive(Debug, Default, Serialize)]
pub struct Contents {
    /// Names of the backups.
    backups: Vec<String>,
    /// Names of the pictures.
    images: Vec<String>,
}

/// Whether text consists of digits where the pattern has a `0`, and equals the pattern elsewhere.
fn matches(text: &str, pattern: &str) -> bool {
    text.len() == pattern.len()
        && text.bytes().zip(pattern.bytes()).all(|(t, p)| match p {
            b'0' => t.is_ascii_digit(),
            _ => t == p,
        })
}

/// Whether a file of this kind can have this name.
fn is_valid(kind: Kind, name: &str) -> bool {
    match kind {
        Kind::Backup => matches(name, "FloatNote 0000-00-00 00.00.00.zip"),
        Kind::Image => name.split_once('.').is_some_and(|(hash, extension)| {
            hash.len() == 64
                && hash.bytes().all(|b| b.is_ascii_hexdigit())
                && (1..=4).contains(&extension.len())
                && extension.bytes().all(|b| b.is_ascii_lowercase())
        }),
    }
}

/// Finds the path of a file in the backup folder.
fn file(root: &Path, kind: Kind, name: &str) -> Result<PathBuf, String> {
    if !is_valid(kind, name) {
        return Err(format!("\"{name}\" is not the name of a backup file."));
    }
    // A folder on a drive that is not plugged in must not be created somewhere else.
    if !root.is_dir() {
        return Err(format!(
            "The backup folder {} cannot be found.",
            root.display()
        ));
    }
    Ok(match kind {
        Kind::Backup => root.join(name),
        Kind::Image => root.join(IMAGES).join(name),
    })
}

/// Lists the files of one kind in a folder. A folder that does not exist has none.
fn names(folder: &Path, kind: Kind) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| is_valid(kind, name))
        .collect();
    names.sort();
    names
}

/// Lists everything in the backup folder.
fn list(root: &Path) -> Result<Contents, String> {
    if !root.is_dir() {
        return Err(format!(
            "The backup folder {} cannot be found.",
            root.display()
        ));
    }
    Ok(Contents {
        backups: names(root, Kind::Backup),
        images: names(&root.join(IMAGES), Kind::Image),
    })
}

/// Stores a file.
fn write(root: &Path, kind: Kind, name: &str, data: &[u8]) -> Result<(), String> {
    let path = file(root, kind, name)?;
    let explain = |error: std::io::Error| format!("The backup could not be written: {error}");
    fs::create_dir_all(path.parent().unwrap_or(root)).map_err(explain)?;
    // Renamed once complete, so that a full disk or a crash never leaves half a backup behind.
    let unfinished = path.with_extension("part");
    fs::write(&unfinished, data)
        .and_then(|()| fs::rename(&unfinished, &path))
        .map_err(|error| {
            let _ = fs::remove_file(&unfinished);
            explain(error)
        })
}

/// The file that remembers the backup folder.
fn setting(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(folder.join("backup-folder.txt"))
}

/// The backup folder, or an error when none was chosen.
fn root(app: &AppHandle) -> Result<PathBuf, String> {
    backup_folder(app.clone())
        .map(PathBuf::from)
        .ok_or_else(|| "No backup folder was chosen.".into())
}

/// Tells which folder backups go to.
#[tauri::command]
pub fn backup_folder(app: AppHandle) -> Option<String> {
    fs::read_to_string(setting(&app).ok()?).ok()
}

/// Lets the user pick a folder. Returns the new backup folder, or nothing if they changed their mind.
#[tauri::command]
pub async fn backup_choose(app: AppHandle) -> Result<Option<String>, String> {
    // Runs outside the main thread, as commands marked async do, so waiting does not freeze the window.
    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let picked = picked.into_path().map_err(|e| e.to_string())?;
    // Picking an existing backup folder again should not nest another one inside.
    let root = if picked.ends_with(FOLDER) {
        picked
    } else {
        picked.join(FOLDER)
    };
    fs::create_dir_all(&root).map_err(|e| format!("That folder cannot be used: {e}"))?;
    let path = root
        .to_str()
        .ok_or("That folder has a name FloatNote cannot remember. Please choose another one.")?;
    let setting = setting(&app)?;
    fs::create_dir_all(setting.parent().unwrap_or(&root))
        .and_then(|()| fs::write(&setting, path))
        .map_err(|e| e.to_string())?;
    Ok(Some(path.into()))
}

/// Stops backups. The files stay.
#[tauri::command]
pub fn backup_forget(app: AppHandle) -> Result<(), String> {
    fs::remove_file(setting(&app)?).map_err(|e| e.to_string())
}

/// Lists the backups and pictures in the backup folder.
#[tauri::command]
pub async fn backup_list(app: AppHandle) -> Result<Contents, String> {
    list(&root(&app)?)
}

/// Stores a file. Its contents are the request's body, its kind and name come as headers.
#[tauri::command]
pub async fn backup_write(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("The backup did not arrive in one piece.".into());
    };
    let header = |name| {
        let value = request.headers().get(name).and_then(|v| v.to_str().ok());
        value.unwrap_or_default()
    };
    let kind = if header("kind") == "image" {
        Kind::Image
    } else {
        Kind::Backup
    };
    write(&root(&app)?, kind, header("name"), data)
}

/// Reads a file.
#[tauri::command]
pub async fn backup_read(app: AppHandle, kind: Kind, name: String) -> Result<Response, String> {
    let path = file(&root(&app)?, kind, &name)?;
    fs::read(path)
        .map(Response::new)
        .map_err(|error| format!("{name} could not be read: {error}"))
}

/// Deletes an old backup.
#[tauri::command]
pub async fn backup_delete(app: AppHandle, name: String) -> Result<(), String> {
    fs::remove_file(file(&root(&app)?, Kind::Backup, &name)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A backup's name.
    const NAME: &str = "FloatNote 2026-12-31 17.05.09.zip";

    /// Makes an empty folder for one test.
    fn folder(test: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("floatnote-{test}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn stores_and_lists_files() {
        let root = folder("list");
        let image = format!("{}.png", "ab".repeat(32));
        write(&root, Kind::Backup, NAME, b"old").unwrap();
        write(&root, Kind::Backup, NAME, b"new").unwrap();
        write(&root, Kind::Image, &image, b"picture").unwrap();
        fs::write(root.join("my own file.zip"), b"").unwrap();
        let contents = list(&root).unwrap();
        assert_eq!(contents.backups, [NAME]);
        assert_eq!(contents.images, [image]);
        assert_eq!(fs::read(root.join(NAME)).unwrap(), b"new");
        // Nothing unfinished is left over.
        assert_eq!(fs::read_dir(&root).unwrap().count(), 3);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_names_that_leave_the_folder() {
        let root = folder("names");
        for name in [
            "../secret.zip",
            "/etc/passwd",
            "",
            "notes.zip",
            "FloatNote 2026-12-31 17.05.09.zip/x",
        ] {
            assert!(file(&root, Kind::Backup, name).is_err(), "{name}");
            assert!(file(&root, Kind::Image, name).is_err(), "{name}");
        }
        assert!(file(&root, Kind::Image, &format!("{}.p/g", "ab".repeat(32))).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reports_a_missing_folder_instead_of_creating_it() {
        let root = folder("missing");
        fs::remove_dir_all(&root).unwrap();
        assert!(write(&root, Kind::Backup, NAME, b"")
            .unwrap_err()
            .contains("cannot be found"));
        assert!(list(&root).is_err());
        assert!(!root.exists());
    }
}
