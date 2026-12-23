import "./storage";

// Everything else waits for what storage.ts puts in place, and shares its files with nothing that runs before it.
void import("./start");
