fn main() {
    println!("cargo:rerun-if-env-changed=SPECTRA_BRIDGE_DATA_DIR");
    // Naming the commands closes them to every page but the ones a capability
    // opens them to (src/page_bridge.rs, src/first_run.rs).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "bridge_request",
        "bridge_socket_open",
        "bridge_socket_send",
        "bridge_socket_close",
        "desktop_first_run",
        "desktop_first_run_setup",
        "desktop_first_run_done",
        "overlay_open",
        "overlay_hide",
        "overlay_shortcut",
        "overlay_set_shortcut",
    ])))
    .expect("the app could not be described to Tauri");
}
