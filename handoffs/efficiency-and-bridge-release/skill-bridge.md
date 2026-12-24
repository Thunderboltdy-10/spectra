---
name: bridge
description: Reminder for any change to the Spectra Bridge (anything under bridge/, the Bridge workflows, or Bridge config). Use whenever Bridge code, config or release workflows will be modified.
---

# Bridge changes

Always keep web and Bridge changes backward compatible with older installed Bridge versions. Users may not have received the latest update: detect supported capabilities and handle missing features gracefully.

After the normal Bridge tests and checks pass (`cargo test` in `bridge/`, plus any affected web/Vitest tests), run a local Windows simulation of the GitHub release workflow's Windows leg (`bridge/releases-repo/release.yml`, which runs in the public releases repository; `windows-latest` / `x86_64-pc-windows-msvc`):

```bash
cd bridge/bridge-app
export SPECTRA_CONVEX_URL=<hosted Convex URL> SPECTRA_ORIGINS=https://spectra.ink
python ../scripts/verify-release-env.py
cargo install tauri-cli --version 2.11.5 --locked   # skip if already that version
cargo tauri icon icons/app-icon.png
cargo tauri build --bundles nsis --target x86_64-pc-windows-msvc
```

Use the hosted values from the deploy env files (never localhost). Without `TAURI_SIGNING_PRIVATE_KEY` the updater signature step fails; that alone is expected locally — any other failure is a real one. If the workflow itself changed, mirror its new steps instead of these.

**Never create or push `desktop-v*` (or old `bridge-v*`) tags** (that triggers a public release) unless Pablo explicitly asks.
