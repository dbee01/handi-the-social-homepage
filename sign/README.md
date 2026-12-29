# sign.handihomepage.com — handi-pack link signing service

A standalone, single-purpose signing service. It receives a handi-pack URL from
the builder forms and returns the same URL with a signed `&id=<sig>` appended.

The signature is **SHA-256 over the canonical query string, keyed by a secret
salt (`SHA_ID_SALT`) that only lives on the server** — so the browser never
learns the salt and cannot forge a valid id on its own.

This is a **separate** service from the main `server.js` app. It has its own
entrypoint, its own port, and runs behind its own subdomain
(`sign.handihomepage.com`), deployed to Hostinger as its own Node.js application.

## Flow

```
builder.html / builder-admin.html  ("Generate Link")
  └─> POST https://sign.handihomepage.com/sign   { url: "...?handi-pack=..." }
  └─> 200 { url: "...?handi-pack=...&id=<sha256>" }
```

The receiving dashboard (`senior.handihomepage.com`) re-verifies that `id` on
every incoming `?handi-pack=` request **before rendering**; an invalid or missing
id shows "Sorry, page not available. contact support".

## Configuration

Set via Hostinger's env editor. No on-disk `.env` file is read here — values come
from the process environment. **The salt must match the one used by the main app.**

| Key | Default | Purpose |
| --- | --- | --- |
| `SHA_ID_SALT` | — *(required, ≥ 12 chars)* | Secret salt the signature is keyed by. |
| `SIGN_PORT` | `8082` | Port this host listens on. |

**Production (`sign.handihomepage.com`) env values:**

```
SHA_ID_SALT=<same-value-as-the-main-app>
SIGN_PORT=8082
```

Make sure `SHA_ID_SALT` is the **identical** value set on the
`senior.handihomepage.com` app's env — they are two sides of the same signature.

## Run locally

```sh
node sign/index.js
# or, from the repo root:
SIGN_PORT=8082 SHA_ID_SALT=local-dev-salt node sign/index.js
```

## Endpoints

- `GET /health` — health probe (no auth): reports whether `SHA_ID_SALT` is set.
- `GET /sign?url=...` — sign a URL (returns `{ url }`).
- `POST /sign` — JSON body `{ url }`; returns `{ url }` (CORS-enabled).

## Deploy (Hostinger)

Deploy the contents of this folder (at the **zip root**) as its own Hostinger
Node.js application:

1. `cd sign && zip sign.zip index.js package.json sign.js`
2. Upload `sign.zip` via Hostinger's Node.js app deploy.
3. Hostinger installs deps (`npm install`) so `sign.js`/`index.js` are found.
4. Set `SHA_ID_SALT` (matching the main app) in Hostinger's env editor, restart,
   and verify with `curl https://sign.handihomepage.com/health`.
