//! Build script for the desktop shell.

/// Generates the Tauri context and embeds the Windows resources.
fn main() {
    tauri_build::build();
}
