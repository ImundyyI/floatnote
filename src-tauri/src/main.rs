//! FloatNote's desktop shell. The app itself is the web frontend in `src/`.

// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod onenote;

use onenote::ImportedNotebook;
use tauri::ipc::{InvokeBody, Request};

/// Reads a OneNote file and returns its contents as HTML pages.
///
/// The request body is the file itself, and the `file-name` header its percent-encoded name.
#[tauri::command]
async fn import_onenote(request: Request<'_>) -> Result<ImportedNotebook, String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("The file did not arrive in one piece.".into());
    };
    let name = request
        .headers()
        .get("file-name")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let name = percent_encoding::percent_decode_str(name)
        .decode_utf8_lossy()
        .into_owned();
    let data = data.clone();
    // Large notebooks take a while, so keep them off the thread that serves the window.
    tauri::async_runtime::spawn_blocking(move || onenote::import(&name, &data))
        .await
        .map_err(|error| error.to_string())?
}

/// Opens the main window and runs until it is closed.
fn main() {
    // The frontend decides which clicks open a link, so the plugin must not do it as well.
    let opener = tauri_plugin_opener::Builder::new()
        .open_js_links_on_click(false)
        .build();
    tauri::Builder::default()
        .plugin(opener)
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            import_onenote,
            backup::backup_folder,
            backup::backup_choose,
            backup::backup_forget,
            backup::backup_list,
            backup::backup_write,
            backup::backup_read,
            backup::backup_delete
        ])
        .run(tauri::generate_context!())
        .expect("FloatNote could not start");
}
