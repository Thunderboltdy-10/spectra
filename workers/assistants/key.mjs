import { createHmac } from "node:crypto";
import { prodEnv } from "../../scripts/ops/prod-env.mjs";

/*
 * Works out production's GATEWAY_KEY and writes only that, for a pipe:
 *
 *   node key.mjs | npx wrangler secret put GATEWAY_KEY
 *
 * The app works out the same one (gatewayKeyMatches in assistants/tokens.ts).
 */
const secret = prodEnv({}).SPECTRA_COLLAB_TOKEN_SECRET?.trim();
if (!secret || secret.length < 32) {
  console.error("SPECTRA_COLLAB_TOKEN_SECRET is missing in .env.deploy.production.");
  process.exit(1);
}
if (process.stdout.isTTY) {
  console.error("Pipe this into `npx wrangler secret put GATEWAY_KEY`. It isn't shown on screen.");
  process.exit(1);
}
process.stdout.write(createHmac("sha256", secret).update("spectra-assistants:gateway:v1").digest("base64url"));
