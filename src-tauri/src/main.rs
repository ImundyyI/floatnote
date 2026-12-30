//! FloatNote's desktop shell. The app itself is the web frontend in `src/`.

// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Opens the main window and runs until it is closed.
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("FloatNote could not start");
}
