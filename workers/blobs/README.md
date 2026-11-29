# Blob Worker

Spectra's file bytes, kept in Cloudflare R2 rather than Convex storage
(`docs/workspace/06-data.md`, "Bytes go to R2"). Convex keeps each payload's
metadata, hash and references, and signs short-lived addresses for this
Worker. The Worker checks the address, reads or writes R2, and answers an
upload with a signed receipt of the size and hash it measured. That receipt is
the only proof Convex accepts.

| Route | Who calls it | Signed with |
| --- | --- | --- |
| `PUT` or `POST /b/<key>` | The app server, the mover | An upload address from `payloads:issueUpload` or the mover |
| `GET` or `HEAD /b/<key>` | Anyone holding a read address | A read address from `payloads:get` and the replica readers |
| `DELETE /b/<key>` | Convex, once nothing holds the payload | A delete address |
| `GET /health` | Anyone | None |

A key is `p/<account>/<random>` and is written once. Read addresses last at
least an hour and end on ten-minute steps, so a cached Convex query always
hands out one that still works.

## What moves

- **New bytes** sent through `payloads:issueUpload` (imports, ManageBac
  resources, native saves) go to R2 at once.
- **Old bytes**, and bytes a Bridge still sends to Convex storage, are copied by
  the mover (`convex/blobMover.ts`) every 15 minutes: at most 20 files and
  64 MB a run, smallest first. A row takes its R2 key only when the receipt
  matches its hash and size; then its Convex copy is deleted.
- Without `BLOB_WORKER_URL` and `BLOB_SIGNING_KEY` in Convex, as on a local
  instance, nothing changes: bytes stay in Convex storage.

## Running it locally

```sh
npm install
npm run dev   # serves http://127.0.0.1:8791 over a local R2 bucket
```

`.dev.vars` holds `BLOB_SIGNING_KEY`. To try it against a local instance, set
`BLOB_WORKER_URL=http://127.0.0.1:8791` and the same `BLOB_SIGNING_KEY` in that
instance's Convex env. Once the mover has run, that instance's files live in the
local bucket under `.wrangler/state`: keep the Worker running, or the files
cannot be opened.

## Staging

1. `npx wrangler r2 bucket create spectra-blobs-staging`.
2. `npx wrangler secret put BLOB_SIGNING_KEY --env staging`.
3. `npm run deploy:staging`.
4. In the staging Convex deployment, set `BLOB_WORKER_URL` to the Worker's
   address and `BLOB_SIGNING_KEY` to the same value.

Never point production Convex at a staging Worker.
