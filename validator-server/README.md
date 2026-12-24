# validator.handihomepage.com — hosted feed validator

A standalone HTTP API that validates arbitrary feeds (RSS 2.0, Atom, RSS 1.0/RDF,
and JSON Feed), so ChatGPT (or any client) can pass a URL and get back a
machine-readable verdict.

This is a **separate** service from the main `server.js` app and from
`img-server`. It runs on its own subdomain, deployed to Hostinger as its own
Node.js application (same zip-deploy flow as `img-server`).

## Endpoint

```
POST https://validator.handihomepage.com/api/validate
     { "url": "https://example.com/feed.xml" }
   → { ok, count, valid, results: [ { valid, format, items, title, status, reason, url } ] }

GET  https://validator.handihomepage.com/health
   → { ok, service, configured }
```

Batch version:

```
POST /api/validate  { "urls": [ "…", "…" ] }
```

## Response shape (per feed)

| Field | Meaning |
| --- | --- |
| `valid` | `true` if it is a well-formed feed with ≥1 entry. |
| `format` | `rss` / `atom` / `rdf` / `jsonfeed`. |
| `items` | Number of `<item>` / `<entry>` / JSON `items`. |
| `title` | Feed title (when present). |
| `status` | Upstream HTTP status. |
| `reason` | Failure reason (HTTP error, unrecognised format, no entries, …). |
| `url` | The URL that was validated. |

## Configuration (Hostinger env editor)

| Variable | Default | Purpose |
| --- | --- | --- |
| `VALIDATOR_SHARED_SECRET` | *(unset)* | Optional token clients must present (`X-Shared-Token` header or `?token=`). When unset, the endpoint is open. |
| `VALIDATOR_PORT` | `8082` | Port this host listens on. |
| `VALIDATOR_MAX_BYTES` | `5 MB` | Max feed size to download. |
| `VALIDATOR_TIMEOUT_MS` | `10000` | Upstream fetch timeout. |
| `ALLOW_ANY_HOST` | `false` | Set `"true"` to disable SSRF host filtering (not recommended). |

No on-disk `.env` file is read — values come from the process environment.

## Security

- **SSRF protection is on by default.** The target host must be a public
  hostname that resolves only to public addresses. IP literals, localhost,
  loopback, link-local and private ranges are rejected. This stops the endpoint
  being abused to probe internal services.
- **Auth is optional.** Leave `VALIDATOR_SHARED_SECRET` unset for a public
  utility, or set it to gate calls behind a shared token.

## Deploy (Hostinger)

1. `cd validator-server && zip -r validator-server.zip index.js package.json`
2. Upload `validator-server.zip` via Hostinger's Node.js app deploy for the
   `validator.handihomepage.com` subdomain.
3. Set the env vars in Hostinger's env editor, restart, and verify:

```bash
curl https://validator.handihomepage.com/health
curl -X POST https://validator.handihomepage.com/api/validate \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://feeds.bbci.co.uk/news/rss.xml"}'
```

## For ChatGPT

Tell ChatGPT to `POST { "url": "<feed url>" }` to
`https://validator.handihomepage.com/api/validate`. If `VALIDATOR_SHARED_SECRET`
is set, also pass the `X-Shared-Token` header with the same value.
