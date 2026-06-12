# PHAZE Chat

A modern HTML5 group-chat platform — single-page web client plus a Node.js
API/economy backend. No Flash, no plugins; runs in any modern browser.

## Features

- **Realtime chat** over WebSocket with rooms, private messages, typing
  indicators, message reactions, and emoji/smiley rendering.
- **Ranks & moderation** — guest / member / moderator / owner / admin, shown as
  colored pawns; a full user dialog with kick / ban / gag / promote, gated by a
  permission matrix.
- **Economy** — a soft currency with a store, player-to-player **trade market**
  (with a burn fee), gifting, transfers, daily rewards, and a transaction ledger.
- **Games** — a 50/50 escrowed betting game.
- **Rooms** — searchable directory, create-your-own, and paid promotion.
- **Powers** — CSS/SVG visual effects (name glow, rainbow, gradients, avatar
  auras, badges) applied from a per-user bitmask.
- **Accounts** — registration, multi-device sessions, profiles, avatar picker,
  settings.

## Architecture

| Component | File | Role |
|-----------|------|------|
| Web client (SPA) | `web/index.html`, `web/assets/js/*` | The whole UI |
| Web/API server | `server/web-server.js` | REST API, auth, economy, static files |
| WebSocket bridge | `server/ws-bridge.js` | Browser WebSocket → chat protocol TCP |
| Policy server | `server/policy-server.js` | Legacy socket policy |
| Migrations | `_migration_*.sql` | Schema, applied at container startup |

The web/API layer (accounts, store, trade, 50/50, rooms, profiles) is fully
contained here and runs on **Node + MySQL**. The realtime **chat protocol
server** (the TCP service `ws-bridge` connects to) is a separate component and
is **not included** in this repository — supply your own, or run the web/API
layer standalone.

## Running

```bash
cp .env.example .env      # fill in your MySQL credentials
cd server && npm ci && cd ..
node server/web-server.js  # serves the SPA + API on :8181
```

Or with Docker:

```bash
docker build -t phaze-chat .
docker run --env-file .env -p 8080:8080 phaze-chat
```

Migrations run automatically on container start. MySQL 8 compatible.

## Assets

Avatar, smiley, and sound assets are **not distributed** with this repo (see
`.gitignore`). The client references them by path (`/web_gear/av/<id>.png`,
`/assets/sm2/...`); provide your own art to populate them.

## License

MIT — see [LICENSE](LICENSE).
