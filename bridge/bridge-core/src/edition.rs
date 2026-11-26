//! Which Spectra this is: the one people install, or the development app.
//!
//! The development app is a program of its own. It answers on another port and
//! keeps its journal, works, keys and login under other names, so it can run
//! next to an installed Spectra and neither sees the other's data.
//!
//! Only the build decides: a debug build, or one made with the `dev-app`
//! feature (`npm run local:desktop`). Nothing at run time can turn one into the
//! other, and `build.rs` refuses a `dev-app` build meant for anything but this
//! computer, so it can't be released.

pub const DEVELOPMENT: bool = cfg!(any(debug_assertions, feature = "dev-app"));

const fn either(development: &'static str, installed: &'static str) -> &'static str {
    if DEVELOPMENT { development } else { installed }
}

/// The port this Bridge answers on (shared/bridge-port.ts follows it).
pub const BRIDGE_PORT: u16 = if DEVELOPMENT { 47_625 } else { 47_615 };
/// What the app is called wherever its name shows.
pub const NAME: &str = either("Spectra Dev", "Spectra");
/// The app's identifier, which also names its data folder.
pub const IDENTIFIER: &str = either("com.spectra.bridge.dev", "com.spectra.bridge");
/// The folder under this person's local app data: works kept here, the relay token.
pub const FOLDER: &str = either("Spectra Dev", "Spectra");
/// Under which the system keeps this computer's keys.
pub const KEYRING_SERVICE: &str = either("Spectra Bridge Dev", "Spectra Bridge");
