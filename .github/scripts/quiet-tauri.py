"""Runs `cargo tauri` with its output in a file instead of the run's log.

Releases are built in a public repository, whose logs anyone can read, and the
compiler quotes the source it complains about. The log only says that the build
goes on and how it ended.

Usage: SPECTRA_BUILD_LOG=<file> python quiet-tauri.py build <args>
"""

import os
import subprocess
import sys
import time


def main() -> int:
    log = os.environ.get("SPECTRA_BUILD_LOG")
    if not log:
        print("SPECTRA_BUILD_LOG names the file the output goes to.")
        return 2
    command = os.environ.get("SPECTRA_BUILD_COMMAND", "cargo tauri").split()
    every = float(os.environ.get("SPECTRA_BUILD_SAY_EVERY", "60"))
    began = time.monotonic()
    with open(log, "ab") as out:
        build = subprocess.Popen(command + sys.argv[1:], stdout=out, stderr=subprocess.STDOUT)
        while True:
            try:
                code = build.wait(timeout=every)
                break
            except subprocess.TimeoutExpired:
                print(f"Building, {round((time.monotonic() - began) / 60)} min", flush=True)
    minutes = round((time.monotonic() - began) / 60)
    print(f"Built in {minutes} min" if code == 0 else f"The build failed after {minutes} min; its output is kept on the draft release")
    return code


if __name__ == "__main__":
    sys.exit(main())
