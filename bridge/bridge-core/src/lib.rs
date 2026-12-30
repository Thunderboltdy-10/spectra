// Protocol calls carry many plain fields, and some return shapes are long by nature.
#![allow(clippy::too_many_arguments, clippy::type_complexity)]

pub mod activity;
pub mod agent_relay;
pub mod ai_usage;
pub mod at_work;
pub mod cloud_drive;
pub mod cloud_gate;
pub mod code;
pub mod computer_index;
pub mod computer_names;
pub mod edition;
pub mod folder_rules;
pub mod fs;
pub mod identity;
pub mod journal;
mod locks;
pub mod native_formats;
pub mod office_recent;
pub mod onenote;
pub mod platform;
pub mod protocol;
pub mod retry;
pub mod server;
pub mod sync;
pub mod uploads;
pub mod watcher;
pub mod work_keeper;
pub mod works;
pub mod rooms;

pub use edition::BRIDGE_PORT;
pub const PROTOCOL_VERSION: &str = "1.0";

pub fn development_build() -> bool {
    edition::DEVELOPMENT
        || std::env::current_exe()
            .map(|path| path.components().any(|part| part.as_os_str() == "target"))
            .unwrap_or(true)
}

pub fn app_version() -> &'static str {
    if development_build() {
        concat!(env!("CARGO_PKG_VERSION"), "+dev")
    } else {
        env!("CARGO_PKG_VERSION")
    }
}
