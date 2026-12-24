# img.handihomepage.com — ChatGPT image host

A standalone, single-purpose image-upload layer. ChatGPT generates an image and
hands it here; we store it on disk and return a public URL.

This is a **separate** service from the main `server.js` app. It has its own
entrypoint, its own port, and runs behind its own subdomain (`img.handihomepage.com`),
deployed to Hostinger as its own Node.js application.

## Flow

```
ChatGPT generates an image (OpenAI returns a hosted URL)
  └─> POST https://img.handihomepage.com/api/chatgpt/upload
        Header:  X-Shared-Token: <secret>
        Body:    { "image_url": "https://oaidalleapiprodscus.blob.core.windows.net/..." }
  └─> Server downloads the image, validates it, writes it to <IMAGE_ROOT>/chatgpt/
  └─> 201 { "url": "https://img.handihomepage.com/api/file?name=<file>" }
ChatGPT returns that url to you.
```

## Configuration

Set via Hostinger's env editor (attached to the `img.handihomepage.com` Node
app). No on-disk `.env` file is read — values come from the process environment.

| Key | Default | Purpose |
| --- | --- | --- |
| `CHATGPT_SHARED_SECRET` | — *(required)* | Shared secret ChatGPT must present. |
| `IMAGE_ROOT` | (repo `images/`) | Directory that contains `chatgpt/`. On Hostinger, set to the site's `public_html`. |
| `PUBLIC_BASE_URL` | `https://img.handihomepage.com` | Origin used to build returned URLs. |
| `IMG_PORT` | `8081` | Port this host listens on. |
| `CHATGPT_IMAGE_MAX_BYTES` | `25 MB` | Max accepted image size (bytes). |

**Production (`img.handihomepage.com`) env values:**

```
IMAGE_ROOT=/home/u247564401/domains/img.handihomepage.com/public_html
PUBLIC_BASE_URL=https://img.handihomepage.com
CHATGPT_SHARED_SECRET=<secret>
```

## Run locally

```sh
node img-server/index.js
# or
npm run img-server
```

## Endpoints

- `GET /health` — health probe (no auth).
- `POST /api/chatgpt/upload` — JSON body `{ image_url, filename? }`; the server
  downloads and stores the image. Auth via `X-Shared-Token` header or `?token=`.
- `POST /api/chatgpt/upload/raw` — raw binary upload (image bytes as the body),
  with optional `?filename=` / `?token=`.
- `GET /api/file?name=<file>` — serves stored images.

> **Important:** the image filename is passed as a **query parameter**
> (`/api/file?name=<file>`), not a path segment. Hostinger's LiteSpeed web
> server intercepts any URL whose *path* ends in an image extension (`.png`,
> `.jpg`, …) and tries to serve it statically (→ 500) before it ever reaches
> the Node app. A query-string URL keeps the path extension-free and reaches
> Express reliably.

## Notes for the ChatGPT side

- The token must match `CHATGPT_SHARED_SECRET` exactly. Send it as the
  `X-Shared-Token` header (preferred) or a `?token=` query parameter.
- `filename` is optional. When supplied, it is sanitised (path traversal and
  unsafe characters removed); otherwise a unique name is generated.
- Only image content types are accepted (PNG/JPEG/WebP/GIF/BMP/TIFF). Anything
  else is rejected with `415`, so the endpoint can't be used to host scripts or
  HTML.

## Deploy (Hostinger)

Deploy this folder as its own Hostinger Node.js application:

1. `zip -r img-server.zip index.js package.json`
2. Upload `img-server.zip` via Hostinger's Node.js app deploy.
3. Hostinger installs deps (`npm install`) and restarts the app.

Set the env vars (above) in Hostinger's env editor for the app, restart, and
verify with `curl https://img.handihomepage.com/health` (expect
`"configured":true`).
