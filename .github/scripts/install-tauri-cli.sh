#!/usr/bin/env bash
# The pinned Tauri CLI for a desktop build: the program Tauri publishes, checked
# against its known digest. Anything unexpected falls back to building it from
# source, as every run did before (several minutes on each machine).
# Usage: install-tauri-cli.sh <rust target>
set -uo pipefail

version=2.11.5
target="${1:-}"
case "$target" in
  x86_64-pc-windows-msvc) digest=0768231574a4bea9229fd151c17dbe0118c95955630910a507c3b7f098b09531 ;;
  aarch64-apple-darwin) digest=7734f1d942dbe6e5fea91c1575452f4bf2cc942e6902f2d9d78513baa8527b24 ;;
  x86_64-apple-darwin) digest=535b790c9d1995f67fdb21296a2abbf8026c7846b206cff9b93984eb740eab8b ;;
  *) digest="" ;;
esac
bin="${CARGO_HOME:-$HOME/.cargo}/bin"

prebuilt() {
  [ -n "$digest" ] || return 1
  local dir
  dir="$(mktemp -d)" || return 1
  curl -fsSL --retry 3 --max-time 120 -o "$dir/cli.zip" \
    "https://github.com/tauri-apps/tauri/releases/download/tauri-cli-v${version}/cargo-tauri-${target}.zip" || return 1
  python -c '
import hashlib, os, sys, zipfile
archive, digest, folder = sys.argv[1:]
if hashlib.sha256(open(archive, "rb").read()).hexdigest() != digest:
    raise SystemExit("The Tauri CLI archive is not the one pinned here")
with zipfile.ZipFile(archive) as files:
    name = next(n for n in files.namelist() if os.path.basename(n) in ("cargo-tauri", "cargo-tauri.exe"))
    path = os.path.join(folder, os.path.basename(name))
    with open(path, "wb") as out:
        out.write(files.read(name))
os.chmod(path, 0o755)
' "$dir/cli.zip" "$digest" "$dir" || return 1
  mkdir -p "$bin" && rm -f "$dir/cli.zip" && cp -p "$dir"/cargo-tauri* "$bin/" || return 1
  cargo tauri --version | grep -qF "$version"
}

if prebuilt; then
  echo "Tauri CLI ${version} installed from its release"
else
  echo "Building the Tauri CLI ${version} from source"
  cargo install tauri-cli --version "$version" --locked --force
fi
