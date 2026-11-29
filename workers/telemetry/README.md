# Telemetry Worker

Spectra's usage, costs and page timings, kept in Cloudflare rather than Convex
(`docs/workspace/06-data.md`, "What it costs, measured"; `09-admin.md`, "Where
the data lives"). Convex writes one log line per call, and its log stream sends
those lines here. The gateway sends its sums once a minute, and the app sends
sampled page timings. Dashboards read the Worker with a ten-minute token that
Convex signs.

| Route | Who calls it | Signed with |
| --- | --- | --- |
| `POST /convex` | Convex's log stream | `CONVEX_LOG_SECRET` (`x-webhook-signature`) |
| `POST /gateway` | The collaboration gateway, once a minute | `GATEWAY_TELEMETRY_SECRET` (Bearer) |
| `POST /pages` | The app's sampled page timings | None (allowed origins only) |
| `GET /costs`, `GET /page-timings`, `POST /bills` | The superadmin Costs tab | A superadmin read token |
| `GET /meters` | School and platform usage charts | A superadmin token, or `school:<id>` for that school |
| `GET /health` | Anyone | None |

Each call is joined to a person, sharded by request id across 8 Durable
Objects, and written to Analytics Engine. Once a night, yesterday is rolled
into D1 and anything older than 13 months is dropped.

## Running it locally

```sh
npm install
npm run dev   # applies migrations to the local D1, serves http://127.0.0.1:8790
```

`.dev.vars` holds `CONVEX_LOG_SECRET`, `TELEMETRY_READ_SECRET` and
`GATEWAY_TELEMETRY_SECRET`. Locally, `LOCAL_TOTALS=1` sums straight into D1,
because Analytics Engine has no local query. If a migration changes after it
has been applied locally, delete `.wrangler/state` and run `npm run dev` again.

A local Convex backend has no webhook log stream. Instead, run
`node scripts/local/telemetry-logs.mjs --instance 8` beside the stack. It reads
`convex logs --jsonl` and posts the same signed events to `/convex`.

The instance needs these values to match:

- **Convex env:** `SPECTRA_USAGE_LOG=1`, `TELEMETRY_URL=http://127.0.0.1:8790`, and `TELEMETRY_READ_SECRET`, the same value as in `.dev.vars`.
- **`.env.local`** (read by the app and the gateway): `NEXT_PUBLIC_TELEMETRY_URL`, `TELEMETRY_URL` and `GATEWAY_TELEMETRY_SECRET`.

## Staging

1. `npx wrangler d1 create spectra-telemetry-staging`, then put its id in `env.staging.d1_databases[0].database_id` in `wrangler.jsonc`.
2. Set the three secrets: `npx wrangler secret put <NAME> --env staging` for `CONVEX_LOG_SECRET`, `TELEMETRY_READ_SECRET` and `GATEWAY_TELEMETRY_SECRET`.
3. Run `npm run deploy:staging`. It applies the migrations remotely, then deploys.
4. In the staging Convex deployment:
   - Add a webhook log stream pointing at `https://<worker>/convex`, with `CONVEX_LOG_SECRET` as its secret.
   - Set `SPECTRA_USAGE_LOG=1`, `TELEMETRY_URL` and `TELEMETRY_READ_SECRET`.
   - **Without `SPECTRA_USAGE_LOG=1` no usage or meter lines are written, and those meters are lost.** Convex no longer keeps them.
5. Give the gateway `TELEMETRY_URL` and `GATEWAY_TELEMETRY_SECRET`.
6. Give the web app `NEXT_PUBLIC_TELEMETRY_URL`.

Deploy the gateway before the web app, as for every gateway change. Never point
production Convex at a staging Worker.
