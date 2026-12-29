# html2rss.handihomepage.com — hosted RSS feed builder

An **upstream-vendored** copy of [mammadovziya/rss-gen](https://github.com/mammadovziya/rss-gen),
a Next.js App Router app that turns websites (which don't publish their own
feed) into reusable RSS feeds. It runs on its own subdomain as a standalone
service, separate from the main `server.js` app, `img-server`, and
`validator-server`.

- Pick the repeated "card" on a page, click title/link/image/date fields, and
  save it as a reusable feed recipe.
- Stable feed URLs at `/rss/<feed-id>.xml`, plus ad-hoc one-off feeds at
  `/feed.xml?url=…`.
- Static HTML extraction by default, local Playwright Chromium (Docker/local),
  or a remote browser endpoint for JS-heavy pages.
- Upstash Redis for durable hosted recipes (optional).

> Upstream source: https://github.com/mammadovziya/rss-gen (cloned at
> `main`). Update with `git pull` in this directory, or re-clone and copy the
> changed files over.

## Prerequisites

- Node **>= 22** (this app uses Next.js 16 / React 19).
- A writable data directory for saved feeds when Redis isn't configured.

## Run locally

```bash
npm install          # first time
npm run dev          # http://localhost:3000
```

Production build + serve:

```bash
npm run build
npm start            # next start; binds HOST:PORT
```

## Docker

```bash
docker compose up --build   # publishes only to 127.0.0.1:3000
```

Saved feeds, backups, and health data live in `./data` (mounted to `/data`
inside the container).

## Feed URLs

```text
https://html2rss.handihomepage.com/rss/<feed-id>.xml     # saved recipe
https://html2rss.handihomepage.com/feed.xml?url=<encoded url>   # ad-hoc
```

## Configuration (environment)

Set via the host's environment (e.g. Hostinger env editor). No on-disk `.env`
is read at runtime — see `.env.example` for the full template.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. |
| `HOST` | `127.0.0.1` | Bind host. Use `0.0.0.0` only behind a trusted firewall/reverse proxy. |
| `DATA_DIR` | `./data` | Local storage dir when Redis is not configured. |
| `UPSTASH_REDIS_REST_URL` | empty | Hosted persistence for saved feeds + feed health. |
| `UPSTASH_REDIS_REST_TOKEN` | empty | Token for the Upstash Redis REST API. |
| `STORAGE_PREFIX` | `rss-gen` | Key prefix for hosted Redis storage. |
| `CORS_ORIGIN` | empty | Optional single allowed browser origin. Empty = same-origin only. |
| `BROWSER_WS_ENDPOINT` | empty | Optional remote Chrome/Browserless CDP endpoint for browser mode. |
| `BROWSER_WS_MODE` | `cdp` | `cdp` (Chrome DevTools) or `playwright` (Playwright server). |

SSRF protection and private-network blocking are **on by default** (localhost,
private IPs, link-local, and internal hostnames are refused). There is no
telemetry.

## API

```http
GET    /health
GET    /api/privacy
GET    /api/feeds
GET    /api/feeds/:id
POST   /api/preview
POST   /api/builder-page
POST   /api/feeds
PUT    /api/feeds/:id
DELETE /api/feeds/:id
GET    /api/feed-health
POST   /api/feeds/:id/test
GET    /api/export
POST   /api/import
GET    /rss/:id.xml
GET    /feed.xml?url=...
```

## Deploy (Hostinger)

This is a Next.js app, so it's heavier than the `img-server`/`validator-server`
Express micro-services. Host it as a standalone Node.js app for the
`html2rss.handihomepage.com` subdomain. The `output: "standalone"` setting makes
the build self-contained.

### Build & package

```bash
cd html2rss
npm ci
bash deploy.sh        # builds + produces html2rss.zip
```

`deploy.sh` assembles `.next/standalone` (server.js + its own node_modules) and
`.next/static` into the archive, so the zip runs with `node server.js`.

### Upload & run

1. Upload `html2rss.zip` via Hostinger's Node.js app deploy for the
   `html2rss.handihomepage.com` subdomain (entry point `server.js`, Node >= 22).
2. Set env vars in Hostinger's env editor (`PORT`, `HOST`, `DATA_DIR`, and any
   Redis/browser vars from `.env.example`), then restart and verify:

   ```bash
   curl https://html2rss.handihomepage.com/health
   curl 'https://html2rss.handihomepage.com/feed.xml?url=https%3A%2F%2Fexample.com%2Fnews'
   ```

### Manually (without the zip)

```bash
npm ci
npm run build
node .next/standalone/server.js   # uses PORT + HOST from the environment
```

If you run the standalone server, also copy `.next/static` next to it (the
server serves it from `.next/static`).

## Privacy & safety

Binds to `127.0.0.1` by default; publishes only to `127.0.0.1` under Docker
Compose. It does not bypass CAPTCHA, login walls, paywalls, robots
restrictions, or access control. Target sites still see the host's IP — use a
network-level proxy/VPN if IP anonymity matters.
