import { defineApp } from "convex/server";

// The three orgNodeCount* aggregate components were replaced by plain counts
// (convex/orgNodeTallies.ts). Deleting them on a deployment that still has
// them: Dashboard → Data → the unmounted component → delete.
const app = defineApp();

export default app;
