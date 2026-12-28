//! The Code page's side of Spectra for desktop without its window, to try the
//! page against real agents: the real routes, on the development port, paired
//! with one local page. The "picker" always gives the one folder named here.
//!
//!   cargo run -p spectra-bridge-core --example code_page -- <folder> <page origin> <data folder> <deployment> <account id>
//!
//! It prints the session the page needs (`spectra.bridge.session` in its
//! localStorage). The threads go where the development app keeps its own.

use std::path::PathBuf;
use std::sync::Arc;

use spectra_bridge_core::protocol::LocalControlSnapshot;
use spectra_bridge_core::server::{LocalBridgeControl, ServerState, serve};

struct OneFolder(PathBuf);

fn no<T>() -> Result<T, String> {
    Err("Not in this trial.".into())
}

#[async_trait::async_trait]
impl LocalBridgeControl for OneFolder {
    async fn auto_pair(&self, _: &str) -> Result<(), String> { no() }
    async fn request_update(&self) -> Result<String, String> { no() }
    fn snapshot(&self) -> LocalControlSnapshot { LocalControlSnapshot::default() }
    async fn select_mount(&self) -> Result<Option<spectra_bridge_core::fs::SyncedFile>, String> { no() }
    async fn retry_mount(&self, _: &str) -> Result<(), String> { no() }
    async fn remove_mount(&self, _: &str) -> Result<(), String> { no() }
    async fn set_mount_paused(&self, _: &str, _: bool) -> Result<(), String> { no() }
    async fn set_sync_paused(&self, _: bool) -> Result<(), String> { no() }
    async fn open_logs(&self) -> Result<(), String> { no() }
    async fn open_file(&self, _: &str, _: &str) -> Result<(), String> { no() }
    async fn reveal_file(&self, _: &str, _: &str) -> Result<(), String> { no() }
    async fn unpair(&self) -> Result<(), String> { no() }
    async fn pick_code_folder(&self) -> Result<Option<PathBuf>, String> { Ok(Some(self.0.clone())) }
    async fn allow_code_terminal(&self, folder: &std::path::Path) -> Result<bool, String> {
        println!("terminal asked for {}: yes", folder.display());
        Ok(true)
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [folder, origin, data, deployment, account] = &args[..] else { anyhow::bail!("code_page <folder> <page origin> <data folder> <deployment> <account id>") };
    let state = Arc::new(ServerState::with_origins([origin.as_str()], true));
    state.install_local_control(Arc::new(OneFolder(folder.into())));
    let token = state.pair(origin.clone());
    state.set_device_id("code-trial".into());
    let works = PathBuf::from(data).join("works.db");
    std::fs::create_dir_all(data)?;
    let identity = state.pairing_identity().expect("paired just now");
    state.prepare_work_rooms(&identity, works.clone(), works, deployment.clone(), "none".into(), account.clone()).await?;
    println!("session {token}");
    serve(state).await
}
