import { startOpening } from "../src/features/spectra/life/opening";

/** What the desktop app's start page runs (bridge/bridge-app/desktop/index.html). */
Object.assign(window, { spectraOpening: startOpening });
