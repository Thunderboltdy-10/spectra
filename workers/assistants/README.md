# Assistants Worker

The one public door ChatGPT and Claude reach Spectra through, at
`https://mcp.spectra.ink/mcp` (`docs/MCP.md`, "The public address"). The app
itself only answers requests that carry this Worker's key, so everything not
listed in `src/routes.mjs` is a 404.

| Address | Goes to |
| --- | --- |
| `/mcp`, `/oauth/*`, `/.well-known/oauth-*`, `/view/session`, `/view/token`, `/view/room`, `/view/api/*` | The app's `/api/assistants/*`, with the key and the public address. No cookies or client addresses |
| `/_spectra/realtime`, `/_spectra/agent-hub/browser` (sockets) | The editing gateway on Fly |
| `/view/assets/*`, `/view/manifest.json` | Cloudflare itself, compressed. These requests are free and don't run the Worker |

`node view.mjs` builds the view into `public/` and adds the files of every
build that was live in the last 30 days, because an open chat goes on asking
for them. It reads those from the live address, so a deploy from any computer
keeps them.

`npm run deploy:prod` deploys it with any change to the app, since the view is
made of the app's own code.

## First time

```sh
npm install
node view.mjs --first
npx wrangler deploy
node key.mjs | npx wrangler secret put GATEWAY_KEY
```

`spectra.ink` must be active in the same Cloudflare account; the first deploy
makes the `mcp` record and its certificate. Leave Cloudflare's bot blocking
off for this name, because ChatGPT and Claude are bots.

Then in Vercel, Production: `SPECTRA_MCP_ENABLED=1`,
`SPECTRA_MCP_ADDRESS=https://mcp.spectra.ink/mcp`, and `SPECTRA_MCP_PEOPLE`
for the people to let in besides the operators. Clerk needs its Native API on.

## Turning it off

Take `SPECTRA_MCP_ENABLED` out of Vercel and redeploy. Every connection then
answers 404. To end one person's, they disconnect it in Connections.
