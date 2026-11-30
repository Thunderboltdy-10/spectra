# Spectra events Worker

Every provider push (Google Drive, Microsoft Graph, Notion) arrives here first. The Worker checks each ping,
gathers a connection's pings for a few seconds in a Durable Object and sends Convex one signed batch
(docs/workspace/03-connections.md, "One change pipeline for every provider").

```
ping → /google | /microsoft | /notion → verify → Gatherer (one per connection) → POST <CONVEX_SITE_URL>/events/batch
```

## Routes

| Route | Checks |
| --- | --- |
| `POST /google` | Drive's channel token (`x-goog-channel-token`), a signature over the connection id made with `EVENTS_KEY`. The `sync` hello after watching is ignored. |
| `POST /microsoft` | Graph's `clientState` on each notification, the same kind of token. Answers Graph's validation handshake. Lifecycle notes (reauthorise, removed, missed) pass through so Convex remakes the subscription. |
| `POST /notion` | Notion's `x-notion-signature` over the raw body with `NOTION_WEBHOOK_VERIFICATION_TOKEN`. The first verification ping is logged so the token can be copied into the integration. |
| `POST /test` | Only with `LOCAL=1`. Builds a correctly signed ping for one provider and sends it through the route above. `/dev/events` in the app calls it. |
| `GET /health` | `{ ok: true }` |

Nothing is stored for a channel: its secret is derived from the connection id and `EVENTS_KEY`, so the Worker
checks a ping without a lookup. Spectra's own Notion edits are dropped here for an hour (Convex names the bots in its
answer to each batch); Drive and Graph echoes are dropped in Convex when it reads the change list, because only Convex
knows which version it wrote last.

## Running it locally

```powershell
cd workers/events
npm install
npm run dev
```

It listens on 8787 and sends batches to instance 8's Convex site (`http://127.0.0.1:3003`). For another instance,
pass `--var CONVEX_SITE_URL:<its site address>`.

Secrets go in `workers/events/.dev.vars` locally (never committed):

- `EVENTS_KEY`: the same value as Convex's `SPECTRA_EVENTS_KEY`.
- `NOTION_WEBHOOK_VERIFICATION_TOKEN`: from the Notion integration's webhook settings.

Then open `/dev/events` in the app and press **Send a test event** on a connection. Real provider pushes need a public
address: start a quick tunnel with `npx cloudflared tunnel --url http://localhost:8787` and use that address as the
test channel's webhook, then stop the tunnel and remove the channel when done.

## Staging

`npm run deploy:staging` deploys `spectra-events-staging`. Replace `CONVEX_SITE_URL` under `env.staging` in
`wrangler.jsonc` with the staging deployment's site address first, and set both secrets with `wrangler secret put
--env staging`. Nothing here deploys to production.
