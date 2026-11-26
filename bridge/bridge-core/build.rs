//! The development app serves Spectra running on this computer and nothing else.

fn main() {
    println!("cargo:rerun-if-env-changed=SPECTRA_CONVEX_URL");
    println!("cargo:rerun-if-env-changed=SPECTRA_ORIGINS");
    if std::env::var_os("CARGO_FEATURE_DEV_APP").is_none() {
        return;
    }
    for name in ["SPECTRA_CONVEX_URL", "SPECTRA_ORIGINS"] {
        for address in std::env::var(name).unwrap_or_default().split(',').map(str::trim).filter(|value| !value.is_empty()) {
            let host = address.split("://").nth(1).unwrap_or_default().split(['/', ':']).next().unwrap_or_default();
            assert!(
                matches!(host, "localhost" | "127.0.0.1"),
                "the dev-app feature is only for Spectra running on this computer, not {address}"
            );
        }
    }
}
