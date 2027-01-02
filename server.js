/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// index.js - Infomaniak Production Ready
const express = require("express");
const cors = require("cors");
const axios = require("axios");
const path = require("path");
const fs = require("fs");
const https = require("https");
const crypto = require("crypto");

const gtfsrt = require("./proto/gtfs-rt.js");
const gtfsServer = require("./js/core/gtfs-server.js");
const sign = require("./sign/sign.js");

// Simple .env loader (avoids dotenv compatibility issues).
// A key already present in the real environment (or set by an earlier file)
// always wins, so host-injected variables stay authoritative.
function loadEnvFile(envPath) {
  try {
    const envContent = fs.readFileSync(envPath, "utf8");
    for (const line of envContent.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx < 1) continue;
      const key = trimmed.substring(0, eqIdx).trim();
      let val = trimmed.substring(eqIdx + 1).trim();
      // Strip surrounding quotes
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
    return true;
  } catch (e) {
    console.warn(`   ⚠️ Could not load ${envPath}:`, e.message);
    return false;
  }
}

// Candidate env files, highest priority first:
//   1. HANDI_ENV_FILE — explicit override path.
//   2. .env next to server.js (the repo / deploy copy).
//   3. A STABLE file above the versioned app dir. The live layout is
//      hbuilds/versions/<uuid>/nodejs, so this resolves to hbuilds/.env and
//      survives the `hbuilds/current` symlink swaps that replace the app dir
//      (and with it the repo .env). No-op on a plain checkout locally.
const ENV_FILES = [];
if (process.env.HANDI_ENV_FILE) ENV_FILES.push(process.env.HANDI_ENV_FILE);
ENV_FILES.push(path.join(__dirname, ".env"));
if (path.basename(path.resolve(__dirname, "..", "..")) === "versions") {
  ENV_FILES.push(path.join(path.resolve(__dirname, "..", "..", ".."), ".env"));
}
for (const envPath of ENV_FILES) {
  if (fs.existsSync(envPath) && loadEnvFile(envPath)) {
    console.log(`   → Loaded .env file: ${envPath}`);
  }
}

// -----------------------------------------------------------------------------
// FEED RELAY FLAG – when ON (default), feeds that fail directly or are
// IP-blocked (e.g. rte.ie 403s) are retried through the proxy/relay list in
// fetchFeedWithRelay() below. Set to false, or FEED_RELAY_ENABLED=false in
// .env, to always fetch feeds directly from this server's IP.
// -----------------------------------------------------------------------------
const FEED_RELAY_ENABLED = process.env.FEED_RELAY_ENABLED !== "true";

const app = express();
const PORT = process.env.PORT || 8080;

// -----------------------------------------------------------------------------
// ONE-TIME WEBRTC IDENTITY RESET
// -----------------------------------------------------------------------------
// Wipes the server-side identity files (handles, presence, contacts) exactly
// once, on the first boot after this code ships, so all devices regenerate a
// fresh `handi_<8>` WebRTC identity. A sentinel file marks the reset as done;
// subsequent starts no-op. To force a future reset, delete the sentinel.
// -----------------------------------------------------------------------------
const WEBRTC_RESET_SENTINEL = path.join(
  __dirname,
  "data",
  ".webrtc-identity-v2-reset",
);

function resetWebrtcIdentityData() {
  // Explicit env override always wins and also (re)creates the sentinel.
  const force = process.env.HANDI_RESET_WEBRTC_IDENTITIES === "true";
  if (!force && fs.existsSync(WEBRTC_RESET_SENTINEL)) return;

  const dataDir = path.join(__dirname, "data");

  // Remove the identity files (including any stale `.bak` backups).
  const globs = [
    path.join(dataDir, "webrtc-handles.json"),
    path.join(dataDir, "webrtc-presence.json"),
    path.join(dataDir, "webrtc-contacts.json"),
    path.join(dataDir, "webrtc-handles.json.bak"),
    path.join(dataDir, "webrtc-presence.json.bak"),
    path.join(dataDir, "webrtc-contacts.json.bak"),
  ];
  for (const file of globs) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        console.log(`   → Reset WebRTC identity data: ${path.basename(file)}`);
      }
    } catch (e) {
      console.warn(`   ⚠️ Could not reset ${path.basename(file)}:`, e.message);
    }
  }

  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(WEBRTC_RESET_SENTINEL, String(Date.now()), "utf8");
    console.log("   → WebRTC identity reset complete.");
  } catch (e) {
    console.warn("   ⚠️ Could not write WebRTC reset sentinel:", e.message);
  }
}
resetWebrtcIdentityData();

// -----------------------------------------------------------------------------
// CONTINUOUS IDENTITY NORMALIZATION
// -----------------------------------------------------------------------------
// Presence entries keyed by anything other than the new `handi_<8>` format
// (e.g. devices still running old client JS that connect with a legacy
// `handi_user_<uuid>`) are dropped so stale identities never linger in the
// roster. This runs at startup and before every presence read.
// -----------------------------------------------------------------------------
const WEBRTC_IDENTITY_RE = /^handi_[a-z0-9]{8}$/i;

function normalizeWebrtcPresence() {
  const file = path.join(__dirname, "data", "webrtc-presence.json");
  try {
    if (!fs.existsSync(file)) return;
    const raw = fs.readFileSync(file, "utf8");
    if (!raw) return;
    const all = JSON.parse(raw);
    const cleaned = {};
    for (const key in all) {
      if (WEBRTC_IDENTITY_RE.test(key)) cleaned[key] = all[key];
    }
    if (Object.keys(cleaned).length !== Object.keys(all).length) {
      fs.writeFileSync(file, JSON.stringify(cleaned, null, 2), "utf8");
      console.log(
        `   → Dropped ${Object.keys(all).length - Object.keys(cleaned).length} stale WebRTC presence entries.`,
      );
    }
  } catch (e) {
    /* best effort */
  }
}
normalizeWebrtcPresence();

app.use(cors());
app.use(express.json());

// Serve favicon
app.get("/favicon.ico", (req, res) =>
  res.sendFile(path.join(__dirname, "images", "favicon.ico")),
);

// GTFS-RT endpoint URLs (no format param = native protobuf binary)
const REALTIME_URL = "https://api.nationaltransport.ie/gtfsr/v2/TripUpdates";
const VEHICLES_URL = "https://api.nationaltransport.ie/gtfsr/v2/Vehicles";
const API_KEY = process.env.BUS_API_KEY || "";

// -----------------------------------------------------------------------------
// STOP INFO (name + direction)
// -----------------------------------------------------------------------------
const stopInfo = {
  // Route 223 stops (Cork)
  // 8380B246051 = eastbound (Haulbowline), 8380B2420801 = westbound (City Centre / South Mall)
  "8380B246051": { name: "Rochestown Rise", direction: "City Centre" },
  "8380B2420801": { name: "Rochestown Rise", direction: "City Centre" },
  "8370B2420501": { name: "South Mall", direction: "Rochestown" },
  // Route 19 / E1 stops (Dublin Bus)
  "8220DB000092": { name: "Ballymun Library", direction: "Northwood" },
  // Route 202 stops (Cork)
  "8370B248621": { name: "Merchants Quay", direction: "Knocknaheeny" },
  "8370B2365901": { name: "Knocknaheeny Ave", direction: "City" },
  // Map short-form IDs to long-form
  242081: {
    name: "Rochestown Rise",
    direction: "City Centre",
    longId: "8380B2420801",
  },
  242051: {
    name: "South Mall",
    direction: "Rochestown",
    longId: "8370B2420501",
  },
};

// -----------------------------------------------------------------------------
// GENERIC SCHEDULE (GTFS FALLBACK)
// -----------------------------------------------------------------------------
// Returns scheduled times from the GTFS Bus Éireann timetable
async function getGenericSchedule(routeId, stopId, direction) {
  return gtfsServer.getScheduledDepartures(routeId, stopId);
}

// -----------------------------------------------------------------------------
// CACHE
// -----------------------------------------------------------------------------
let cachedData = null;
let lastFetch = 0;
const CACHE_TTL = 30 * 1000; // 30 seconds

// -----------------------------------------------------------------------------
// Static frontend
const publicPath = path.join(__dirname, "public");
const staticPath = fs.existsSync(publicPath) ? publicPath : __dirname;
// Block sensitive files from static serving
app.use("/log.txt", (req, res) => res.status(404).send());
app.use("/.env", (req, res) => res.status(404).send());
app.use("/.env.example", (req, res) => res.status(404).send());
// Never serve the private TWA signing key (or TWA project) from the app host.
app.use("/pwa", (req, res) => res.status(404).send());

// Always revalidate the service worker so cache/version changes are picked up
// promptly (browsers may otherwise serve a stale service-worker.js for 24h).
app.get("/service-worker.js", (req, res) => {
  res.set("Cache-Control", "no-cache, no-store, must-revalidate");
  res.sendFile(path.join(staticPath, "service-worker.js"));
});

// Digital Asset Links for the Cork TWA (Bubblewrap/PWABuilder Android app).
// Served explicitly because express.static ignores dotfiles by default.
app.get("/.well-known/assetlinks.json", (req, res) => {
  const file = path.join(staticPath, ".well-known", "assetlinks.json");
  try {
    res.type("application/json").send(fs.readFileSync(file, "utf8"));
  } catch (e) {
    res.status(404).json([]);
  }
});

// Static PWA manifests must be served as application/manifest+json. Otherwise
// express.static serves them as application/json (the ".json" default), and
// browsers (notably Firefox) treat that as a download instead of parsing it.
app.get("/manifest.json", (req, res) => {
  res.type("application/manifest+json").sendFile(
    path.join(staticPath, "manifest.json"),
  );
});
app.get("/manifests/gaeilge.manifest.json", (req, res) => {
  res.type("application/manifest+json").sendFile(
    path.join(staticPath, "manifests", "gaeilge.manifest.json"),
  );
});
app.get("/manifests/cork.manifest.json", (req, res) => {
  res.type("application/manifest+json").sendFile(
    path.join(staticPath, "manifests", "cork.manifest.json"),
  );
});

// Inbox RSS feed written by the Hostinger mailbox cron (scripts/mail-cron.js).
// The feed lives in a deploy-stable location OUTSIDE the versioned hbuilds app
// dir so it survives the `hbuilds/current` symlink swaps on every deploy:
//   .../hbuilds/feeds/inbox.xml
// It can't be served by express.static(__dirname), so it gets its own route.
const HOSTING_FEED_DIR = path.resolve(__dirname, "..", "..", "..", "feeds");
app.get("/feeds/inbox.xml", (req, res) => {
  res.set("Cache-Control", "no-cache, no-store, must-revalidate");
  res.type("application/rss+xml");
  res.sendFile(path.join(HOSTING_FEED_DIR, "inbox.xml"), (err) => {
    if (err) {
      res.status(404).send("Inbox feed not available yet.");
    }
  });
});

// index:false — let the app.get("/") route below handle / so it can inject
// pack-specific social-graph tags; static middleware must not serve index.html.
app.use(express.static(staticPath, { index: false }));

// Missing prebuilt assets (css/widgets/messages for a signed pack id) must
// 404 with the asset's own content-type, NOT the Express default text/html
// body. A text/html 404 served under X-Content-Type-Options: nosniff is what
// makes the browser emit "Refused to apply style … MIME type text/html" when a
// <link rel=stylesheet> points at a palette that doesn't exist. Returning an
// empty body with the right type lets any stray request fail cleanly.
app.use("/custom/prebuilts", (req, res) => {
  const p = String(req.path || "");
  let type = "text/plain";
  if (/\.css$/i.test(p)) type = "text/css";
  else if (/\.js$/i.test(p)) type = "text/javascript";
  else if (/\.json$/i.test(p)) type = "application/json";
  res.status(404).type(type).send("");
});

// -----------------------------------------------------------------------------
// DYNAMIC PWA MANIFEST FOR SENIOR PACKS
// -----------------------------------------------------------------------------
// A "senior mode" pack (builder-admin.html with the senior checkbox ticked,
// i.e. ?seniors=1) is allowed to be installed as a PWA. This endpoint builds a
// manifest whose start_url boots straight into that pack's full URL, so the
// installed app opens the dashboard directly. The manifest is keyed off the
// pack's signed id when present, otherwise off the handi-pack title.
app.get("/manifest-senior.json", (req, res) => {
  const q = req.query;
  const seniors = String(q.seniors || "") === "1";
  const hasPack =
    (q["handi-pack"] && String(q["handi-pack"]).trim()) ||
    (q.description && String(q.description).trim()) ||
    (q.logo && /^https?:\/\//i.test(String(q.logo)));

  if (!seniors || !hasPack) {
    // Return the error with a manifest content-type (not application/json): if
    // the manifest link ever loses its query params, a 404 as application/json
    // makes Firefox download/manifest-senior.json instead of ignoring it.
    res
      .status(404)
      .type("application/manifest+json")
      .send(JSON.stringify({ error: "No installable senior pack" }));
    return;
  }

  const titleRaw = q["handi-pack"] ? String(q["handi-pack"]).trim() : "";
  const short = titleRaw.slice(0, 12) || "Handi";
  const origin = requestOrigin(req);

// start_url must be the actual dashboard page ("" + the pack's own query),
// NOT this manifest endpoint. Pointing start_url at manifest-senior.json
// makes Firefox treat the "app" as a JSON file and download it instead of
// installing.
//
// Use the RAW original query string rather than re-serialising req.query.
// re-serialising decodes + re-encodes every value, which can drift from the
// exact bytes the link was signed over and then fail signature verification
// when the installed app navigates back to start_url ("Sorry, page not
// available"). req.originalUrl is byte-for-byte what the browser sent and what
// handiPackIsAllowed already verified, so reusing it is safe.
const startUrl = origin + "/" + rawPackQuery(req);

  const packLogo = q.logo && /^https?:\/\//i.test(String(q.logo))
    ? String(q.logo)
    : "/images/icons/handi/handi-512x512.png";
  const themeColor = "#1471ff";

  res.type("application/manifest+json").send(
    JSON.stringify({
      name: titleRaw || "Handi Homepage",
      short_name: short,
      description: q.description ? String(q.description).trim() : "",
      // `id` identifies the app; it must be a stable same-origin URL, not the
      // signed start_url whose query (and thus signature) changes per pack.
      // Android's WebAPK has historically rejected a non-root `id` (or one that
      // carries a query string), causing installs to fail where desktop works.
      id: origin + "/",
      scope: origin + "/",
      start_url: startUrl,
      display: "standalone",
      display_override: ["standalone"],
      background_color: "#f6f8fc",
      theme_color: themeColor,
      orientation: "portrait-primary",
      icons: [
        {
          src: packLogo.startsWith("http") ? packLogo : "/images/icons/handi/handi-192x192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "any maskable",
        },
        {
          src: "/images/icons/handi/handi-512x512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "any maskable",
        },
      ],
      lang: q.lang ? String(q.lang) : "en",
      dir: "ltr",
      prefer_related_applications: false,
    }),
  );
});

// -----------------------------------------------------------------------------
// SOCIAL GRAPH (Open Graph / Twitter) for handi-pack links
// Share-preview crawlers don't execute the client-side pack import in
// index.html, so pack-specific meta tags must already be in the served HTML.
// The pack link query params map to:
//   handi-pack → og:title, description → og:description, logo → og:image.
// Without pack params the static defaults baked into index.html are kept.
// Values are HTML-escaped before injection (they are user-supplied).
// -----------------------------------------------------------------------------
function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Swap the content= of one meta tag. index.html keeps a fixed token layout:
//   <meta … attr="name" … content="…" … />  (whitespace/newlines flexible)
function setMetaContent(html, attr, name, value) {
  const re = new RegExp(
    '<meta\\s+' + attr + '="' + name + '"\\s+content="[^"]*"\\s*/?>',
  );
  if (!re.test(html)) return html;
  const escaped = escapeHtmlAttr(value);
  return html.replace(
    re,
    '<meta ' + attr + '="' + name + '" content="' + escaped + '" />',
  );
}

// Absolute URL of the current request (honours a TLS-terminating proxy).
function fullRequestUrl(req) {
  const proto =
    String(req.headers["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim() || req.protocol || "https";
  const host = req.get("host") || "";
  return proto + "://" + host + req.originalUrl;
}

// Origin (scheme + host) of the current request.
function requestOrigin(req) {
  const proto =
    String(req.headers["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim() || req.protocol || "https";
  const host = req.get("host") || "";
  return proto + "://" + host;
}

// Rebuild a query string from req.query. Express collapses repeated keys into
// arrays and decodes values, so this round-trips the query back to a URL-safe
// string (used to point the manifest link at this exact pack URL).
function buildManifestQuery(req) {
  const url = req.originalUrl || req.url || "";
  const i = url.indexOf("?");
  return i === -1 ? "" : url.slice(i);
}

// The RAW query string of the incoming request (including the leading "?").
// This preserves the exact bytes the client sent — including the signed `id`
// signature and any original percent-encoding — so a URL reconstructed from it
// still verifies against the signature. Falls back to buildManifestQuery when
// originalUrl carries no query. Used for the PWA start_url.
function rawPackQuery(req) {
  const raw = String(req.originalUrl || "");
  const qIdx = raw.indexOf("?");
  if (qIdx === -1) return buildManifestQuery(req);
  return raw.slice(qIdx); // includes the "?"
}

const OG_DEFAULT_DESC =
  "Your personal Handi homepage — your favourite news, radio, podcasts, weather and more.";

// Swap the href= of the canonical <link> tag (kept as a single line in
// index.html).
function setCanonicalHref(html, url) {
  const re = /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/;
  if (!re.test(html)) return html;
  return html.replace(
    re,
    '<link rel="canonical" href="' + escapeHtmlAttr(url) + '" />',
  );
}

// Insert a snippet immediately before the closing </head> tag. This targets
// the LAST </head> occurrence because the string "</head>" can legitimately
// appear earlier inside HTML comments or inline scripts (index.html has an
// Open-Graph comment mentioning the script before "</head>"), and a naive
// String.replace only rewrites the FIRST match — which would bury the injected
// <script> inside a comment where it never executes. Browsers only honour the
// final </head>, so anchoring to the last one is always correct.
function injectBeforeHeadClose(html, snippet) {
  const idx = html.lastIndexOf("</head>");
  if (idx === -1) return html;
  return html.slice(0, idx) + snippet + html.slice(idx);
}

// Insert a snippet immediately AFTER the opening <head> tag. Used for flags
// that must be in scope BEFORE handi-pack.js runs: handi-pack.js is the very
// next <script> after <head>, and it reads window.HANDI_PACK_ADMIN to decide
// whether to persist the admin grant list. Injecting at </head> (the previous
// approach) runs too late — handi-pack.js has already executed by then, so the
// flag is undefined and the premium grant is never written.
function injectAfterHeadOpen(html, snippet) {
  const m = html.match(/<head\b[^>]*>/i);
  if (!m) return html;
  const idx = m.index + m[0].length;
  return html.slice(0, idx) + snippet + html.slice(idx);
}

// Rewrite the href= of specific <link> tags (used for per-pack PWA branding).
// The tag must exist in the static HTML (any whitespace layout).
const LINK_HREF_KINDS = {
  manifest: {
    re: /<link\s+rel="manifest"\s+href="[^"]*"\s*\/?>/, // eslint-disable-line no-useless-escape
    tag: (u) => '<link rel="manifest" href="' + u + '" />',
  },
  "apple-touch-icon": {
    re: /<link\s+rel="apple-touch-icon"\s+href="[^"]*"\s*\/?>/, // eslint-disable-line no-useless-escape
    tag: (u) => '<link rel="apple-touch-icon" href="' + u + '" />',
  },
  "icon-x": {
    re: /<link\s+rel="icon"\s+type="image\/x-icon"\s+href="[^"]*"\s*\/?>/, // eslint-disable-line no-useless-escape
    tag: (u) =>
      '<link rel="icon" type="image/x-icon" href="' + u + '" />',
  },
  "icon-png32": {
    re: /<link\s+rel="icon"\s+type="image\/png"\s+sizes="32x32"\s+href="[^"]*"\s*\/?>/, // eslint-disable-line no-useless-escape
    tag: (u) =>
      '<link rel="icon" type="image/png" sizes="32x32" href="' +
      u +
      '" />',
  },
};
function setLinkHref(html, kind, url) {
  const def = LINK_HREF_KINDS[kind];
  if (!def || !def.re.test(html)) return html;
  return html.replace(def.re, def.tag(escapeHtmlAttr(url)));
}

// Rebuild the single application/ld+json block with the given fields.
function setJsonLd(html, data) {
  const re = /<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/;
  if (!re.test(html)) return html;
  const obj = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: data.name,
    description: data.description,
    url: data.url,
  };
  const block =
    '<script type="application/ld+json">\n' +
    JSON.stringify(obj, null, 2) +
    "\n</script>";
  return html.replace(re, block);
}

// index.html is static for the life of the process — read it once and reuse.
let cachedIndexHtml = null;

// -----------------------------------------------------------------------------
// HANDI-PACK SIGNATURE SERVICE (sign.handihomepage.com also exposes /sign)
// -----------------------------------------------------------------------------
// The builders ask here to mint an `&id=` signature; the / route below verifies
// it. Signing is keyed by SHA_ID_SALT (server-only) so browsers can't forge it.
// -----------------------------------------------------------------------------
function readSignUrl(req) {
  if (req.query && req.query.url !== undefined) return String(req.query.url).trim();
  if (req.body && typeof req.body === "object" && req.body.url !== undefined) {
    return String(req.body.url).trim();
  }
  return "";
}

function signHandler(req, res) {
  const url = readSignUrl(req);
  if (!url) return res.status(400).json({ error: "missing url parameter" });
  try {
    return res.json({ url: sign.signUrl(url) });
  } catch (err) {
    console.error("[sign] signing failed:", err.message);
    return res.status(500).json({ error: "signing unavailable" });
  }
}
app.get("/api/sign", signHandler);
app.post("/api/sign", signHandler);
if (process.env.SIGN_PORT) {
  // Allow this same host to also serve the standalone /sign path (used by the
  // sign.handihomepage.com subdomain when it points at this app).
  app.get("/sign", signHandler);
  app.post("/sign", signHandler);
}

// Verify (and gate) an incoming handi-pack request. Returns true when the URL
// is a bare root visit (no pack params — nothing to check) or the signature
// passes. Returns false when a pack is present but its `id` is missing or wrong.
function isPackRequest(req) {
  const q = req.query || {};
  return !!(
    (q["handi-pack"] && String(q["handi-pack"]).trim()) ||
    (q.elements && String(q.elements).trim()) ||
    (q.colors && String(q.colors).trim())
  );
}

function isLocalhost(req) {
  const host = String(req.get("host") || "").toLowerCase();
  return (
    host.startsWith("localhost") ||
    host.startsWith("127.0.0.1") ||
    host.startsWith("[::1]") ||
    host.startsWith("::1")
  );
}

function handiPackIsAllowed(req) {
  if (!isPackRequest(req)) return true; // plain home page, nothing to verify
  // Local development: render every handi-pack even when its `id` signature
  // is missing or invalid, so unsigned/custom packs can be previewed.
  if (isLocalhost(req)) {
    console.log("[pack] localhost bypass — skipping signature check for", req.get("host"));
    return true;
  }
  try {
    return sign.verifyUrl(fullRequestUrl(req));
  } catch (e) {
    // Fail closed: a missing salt or a malformed URL must not render a pack.
    console.error("[pack] verification error:", e.message);
    return false;
  }
}

const PACK_UNAVAILABLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Page not available</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; font-family: system-ui, sans-serif; background: #f6f8fb; color: #1e293b; }
  .card { max-width: 480px; margin: 24px; padding: 40px 32px; text-align: center; background: #fff; border-radius: 16px; box-shadow: 0 10px 40px rgba(0,0,0,0.08); }
  h1 { margin: 0 0 8px; font-size: 1.4rem; }
  p { margin: 0; color: #64748b; }
</style>
</head>
<body>
  <div class="card">
    <h1>Sorry, page not available</h1>
    <p>contact support</p>
  </div>
</body>
</html>`;

app.get("/", (req, res) => {
  // Gate pack links server-side: if a handi-pack is requested but its signature
  // is missing or invalid, refuse to render the dashboard.
  if (!handiPackIsAllowed(req)) {
    res.status(403).type("html").send(PACK_UNAVAILABLE_HTML);
    return;
  }

  const indexPath = path.join(staticPath, "index.html");
  if (!fs.existsSync(indexPath)) {
    return res.json({
      message: "API running",
      endpoints: ["/api/bus-realtime", "/api/news"],
    });
  }
  if (cachedIndexHtml === null) {
    cachedIndexHtml = fs.readFileSync(indexPath, "utf8");
  }

  let html = cachedIndexHtml;
  const packTitle = req.query["handi-pack"];
  const packDesc = req.query.description;
  const packLogo = req.query.logo;
  const hasPack =
    (packTitle && String(packTitle).trim()) ||
    (packDesc && String(packDesc).trim()) ||
    (packLogo && /^https?:\/\//i.test(String(packLogo)));

  if (hasPack) {
    if (packTitle && String(packTitle).trim()) {
      html = setMetaContent(html, "property", "og:title", String(packTitle).trim());
    }
    if (packDesc && String(packDesc).trim()) {
      html = setMetaContent(
        html,
        "property",
        "og:description",
        String(packDesc).trim(),
      );
    }
    if (packLogo && /^https?:\/\//i.test(String(packLogo))) {
      html = setMetaContent(html, "property", "og:image", String(packLogo).trim());
      html = setMetaContent(html, "name", "twitter:image", String(packLogo).trim());
    }
  }
  // og:url should point at the exact page being shared/crawled.
  const shareUrl = fullRequestUrl(req);
  const originUrl = requestOrigin(req);
  html = setMetaContent(html, "property", "og:url", shareUrl);

  // Canonical is always the host root — pack links share the same app, so
  // the search-engine identity stays on one URL regardless of query params.
  html = setCanonicalHref(html, originUrl);

  // og:image:alt — describe the pack when one is being shared.
  const packTitleStr = packTitle ? String(packTitle).trim() : "";
  html = setMetaContent(
    html,
    "property",
    "og:image:alt",
    packTitleStr ? packTitleStr : "Handi Homepage logo",
  );

  // Meta description (the snippet search engines show).
  const descStr =
    packDesc && String(packDesc).trim()
      ? String(packDesc).trim()
      : OG_DEFAULT_DESC;
  html = setMetaContent(html, "name", "description", descStr);
  html = setMetaContent(html, "property", "og:description", descStr);

  // Structured data for rich results.
  html = setJsonLd(html, {
    name: packTitleStr
      ? packTitleStr
      : "HandiHomepage – Senior Dashboard",
    description: descStr,
    url: originUrl,
  });

  // JS-rendering crawlers must not be bounced to /selector.html or to a
  // clean URL before they read the meta tags: flag them so the client-side
  // redirects can skip themselves.
  const ua = req.headers["user-agent"] || "";
  const isCrawler =
    /bot|crawl|spider|slurp|facebookexternalhit|twitterbot|linkedinbot|whatsapp|telegram|slackbot|discordbot|pinterest|embedly|quora|outbrain|vkshare|headless|python-requests|curl|wget/i.test(
      ua,
    );
  if (isCrawler) {
    html = injectAfterHeadOpen(html, "<script>window.HANDI_BOT=1;</script>");
  }

  // Server has already verified the signed id (handiPackIsAllowed above). If the
  // pack carries the admin flag, tell the client so it can unlock the premium
  // modules this admin-built pack included — the flag is part of the signed
  // canonical string, so it can't be set without a valid signature. Only do this
  // when an actual pack is present (a bare /?admin=1 must grant nothing).
  if (isPackRequest(req) && String(req.query.admin || "") === "1") {
    html = injectAfterHeadOpen(html, "<script>window.HANDI_PACK_ADMIN=1;</script>");
  }

  // Tell the client which per-id prebuilt assets actually exist (css / messages
  // / widgets), so its loaders only request files that are present — a pack
  // built from scratch has a fresh `id` with no matching prebuilt files, and
  // blindly fetching them would emit a 404 ("Failed to load resource: 404")
  // for every missing asset. The map is keyed by the signed id so it can't be
  // spoofed by a bare query param.
  {
    const pid = req.query.id;
    if (pid && /^[a-f0-9]+$/i.test(String(pid))) {
      const id = String(pid);
      const prebuilt = {
        css: fs.existsSync(path.join(staticPath, "custom", "prebuilts", "css", id + ".css")),
        messages: fs.existsSync(path.join(staticPath, "custom", "prebuilts", "messages", id + ".json")),
        widgets: fs.existsSync(path.join(staticPath, "custom", "prebuilts", "widgets", id + ".js")),
      };
      html = injectAfterHeadOpen(
        html,
        "<script>window.HANDI_PACK_PREBUILT=" + JSON.stringify(prebuilt) + ";</script>",
      );
    }
  }

  // PWA manifest + install branding. The Gaeilge pack gets its own manifest
  // so its installable app boots straight into the Gaeilge homepage. Every
  // other handi-pack must NOT get an installable app, and the plain page
  // keeps the default Handi manifest.
  const GAEILGE_PACK_ID =
    "399d4da865fb4bdb40133def9fc830af460764597854c9c5ede61b4d3a371a30";
  // Recognise the Gaeilge pack by its signed id, its pack name, or its logo
  // (unsigned/non-admin shares may only carry name + logo params).
  const gaeilgeTitle = packTitleStr
    ? /^handi-homepage as gaeilge/i.test(packTitleStr)
    : false;
  const gaeilgeLogo =
    packLogo && /gaeilge[-.]/i.test(String(packLogo));
  const isGaeilge =
    (req.query.id &&
      String(req.query.id).trim() === GAEILGE_PACK_ID) ||
    gaeilgeTitle ||
    !!gaeilgeLogo;

  // The Cork pack gets its own manifest too.
  const CORK_PACK_ID =
    "dc3ff1ad0f8f0d7717262d1497ddc2d76ce78f8d53a0e0c00c9367b1de17a2fe";
  const corkTitle = packTitleStr
    ? /^cork homepage/i.test(packTitleStr)
    : false;
  const corkLogo = packLogo && /cork[-.]/i.test(String(packLogo));
  const isCork =
    (req.query.id && String(req.query.id).trim() === CORK_PACK_ID) ||
    corkTitle ||
    !!corkLogo;
  if (isGaeilge) {
    html = setLinkHref(html, "manifest", "/manifests/gaeilge.manifest.json");
    html = setMetaContent(html, "name", "theme-color", "#00c1f2");
    html = setMetaContent(
      html,
      "name",
      "apple-mobile-web-app-title",
      "Gaeilge",
    );
    html = setLinkHref(
      html,
      "apple-touch-icon",
      "/images/icons/gaeilge/gaeilge-180x180.png",
    );
    html = setLinkHref(
      html,
      "icon-x",
      "/images/icons/gaeilge/gaeilge-72x72.png",
    );
    html = setLinkHref(
      html,
      "icon-png32",
      "/images/icons/gaeilge/gaeilge-32x32.png",
    );
  } else if (isCork) {
    html = setLinkHref(html, "manifest", "/manifests/cork.manifest.json");
    html = setMetaContent(html, "name", "theme-color", "#D30000");
    html = setMetaContent(
      html,
      "name",
      "apple-mobile-web-app-title",
      "Cork",
    );
    html = setLinkHref(
      html,
      "apple-touch-icon",
      "/images/icons/cork/cork-180x180.png",
    );
    html = setLinkHref(
      html,
      "icon-x",
      "/images/icons/cork/cork-72x72.png",
    );
    html = setLinkHref(
      html,
      "icon-png32",
      "/images/icons/cork/cork-32x32.png",
    );
  } else if (hasPack) {
    // A senior-mode pack can still be installed as a PWA: point its manifest
    // at the dynamic senior manifest (start_url = this exact pack URL). Every
    // other handi-pack keeps no installable app.
    if (req.query.seniors === "1") {
      // Use the RAW query for the manifest link too, so that when the manifest
      // endpoint reads req.originalUrl to build start_url, it sees the exact
      // signed bytes (not a re-serialised copy) and the installed app's
      // start_url still verifies.
      const manifestQuery = "manifest-senior.json" + rawPackQuery(req);
      html = setLinkHref(html, "manifest", "/" + manifestQuery);
    } else {
      html = html.replace(
        /<link\s+rel="manifest"\s+href="[^"]*"\s*\/?>/,
        "",
      );
    }
  }

  res.type("html").send(html);
});

// -----------------------------------------------------------------------------
// LOGGING
// -----------------------------------------------------------------------------
const LOG_FILE = path.join(__dirname, "log.txt");
// Log viewing is gated by a single secret token (LOG_SECRET_TOKEN in .env),
// supplied as ?token= in the URL — no HTTP basic auth. If unset, the read
// endpoints are disabled (404) so logs are never accidentally public.
const LOG_TOKEN = process.env.LOG_SECRET_TOKEN || "";
// Sensible log-size cap: once the file exceeds LOG_MAX_BYTES it is trimmed to
// the most recent LOG_KEEP_BYTES (aligned to a line boundary). Override the
// cap per host via LOG_MAX_BYTES (bytes) in .env.
const LOG_MAX_BYTES = parseInt(process.env.LOG_MAX_BYTES, 10) || 5 * 1024 * 1024; // 5 MB
const LOG_KEEP_BYTES = parseInt(process.env.LOG_KEEP_BYTES, 10) || 256 * 1024; // keep last 256 KB when trimming
// Only events with level <= LOG_LEVEL are persisted. Level 2 is the current
// default (page loads, errors + all activity); level 1 keeps only important
// events and errors; level 0 disables client event logging entirely. Set
// LOG_LEVEL=1 (or 0) in the production .env for the lightest logging.
const LOG_LEVEL = (() => {
  const v = parseInt(process.env.LOG_LEVEL, 10);
  return Number.isNaN(v) ? 2 : v;
})();

// Ensure log file exists
if (!fs.existsSync(LOG_FILE)) {
  fs.writeFileSync(LOG_FILE, "", "utf8");
}

// Trim the log to its most recent LOG_KEEP_BYTES, starting at a line
// boundary so no partial JSON lines are kept.
function trimLogFile() {
  let fd = null;
  try {
    fd = fs.openSync(LOG_FILE, "r+");
    const stat = fs.fstatSync(fd);
    if (stat.size <= LOG_KEEP_BYTES) return;
    const buf = Buffer.alloc(LOG_KEEP_BYTES);
    fs.readSync(fd, buf, 0, LOG_KEEP_BYTES, stat.size - LOG_KEEP_BYTES);
    let start = 0;
    while (start < buf.length && buf[start] !== 0x0a) start++;
    const keep = start < buf.length ? buf.subarray(start + 1) : buf;
    fs.writeSync(fd, keep, 0, keep.length, 0);
    fs.ftruncateSync(fd, keep.length);
  } catch (e) {
    // Never let log trimming break request handling.
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (e) {}
    }
  }
}

function logWrite(level, event, details, sid) {
  // Lightest logging: drop events more verbose than the configured level.
  if ((level || 1) > LOG_LEVEL) return;
  const ts = new Date().toISOString();
  const line = JSON.stringify({ ts, level, event, details, sid: sid || "-" }) + "\n";
  try {
    const stat = fs.statSync(LOG_FILE);
    if (stat.size + line.length > LOG_MAX_BYTES) trimLogFile();
  } catch (e) {}
  fs.appendFileSync(LOG_FILE, line, "utf8");
}

// Secret-token gate for log reading. Token is supplied as ?token= (or the
// :token path segment). Timing-safe comparison; enabled only when configured.
function requireToken(req, res, next) {
  if (!LOG_TOKEN) {
    return res.status(404).end("Not found");
  }
  const supplied = String(req.query.token || req.params.token || "");
  // Constant-time comparison to avoid trivial timing side channels.
  const a = Buffer.from(supplied);
  const b = Buffer.from(LOG_TOKEN);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(404).end("Not found");
  }
  next();
}

// POST /api/log — write a log entry (no auth needed from dashboard)
app.post("/api/log", (req, res) => {
  const { level, event, details, sid } = req.body;
  if (!event) return res.status(400).json({ error: "Missing event" });
  logWrite(level || 1, event, details || {}, sid);
  res.json({ ok: true });
});

// GET /api/log?token=... — read the live log file
app.get("/api/log", requireToken, (req, res) => {
  try {
    const data = fs.readFileSync(LOG_FILE, "utf8");
    res.type("text/plain").send(data);
  } catch (e) {
    res.status(500).send("Could not read log");
  }
});

// GET /api/log/tail?token=... — last 50 lines
app.get("/api/log/tail", requireToken, (req, res) => {
  try {
    const data = fs.readFileSync(LOG_FILE, "utf8");
    const lines = data.trim().split("\n");
    res.type("text/plain").send(lines.slice(-50).join("\n"));
  } catch (e) {
    res.status(500).send("Could not read log");
  }
});

// ---------------------------------------------------------------------------
// DAILY LOG ARCHIVE — rotate log.txt at midnight into data/logs/YYYY-MM-DD.json
// so each day's activity (plus the daily health report) is browsable later.
// The live log.txt remains a single current-day file; archives are immutable
// and read back through the same authenticated endpoints below.
// ---------------------------------------------------------------------------
const LOG_ARCHIVE_DIR = path.join(__dirname, "data", "logs");
const LOG_ROTATE_ENABLED = process.env.LOG_ROTATE_ENABLED !== "false";

function localDate() {
  // Europe/Dublin date (approximated via UTC offset for the archive key).
  const now = new Date();
  const shifted = new Date(now.getTime() + 0 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function archivePathFor(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || "")) return null;
  return path.join(LOG_ARCHIVE_DIR, `${dateKey}.json`);
}

function listArchivedDays() {
  try {
    if (!fs.existsSync(LOG_ARCHIVE_DIR)) return [];
    return fs
      .readdirSync(LOG_ARCHIVE_DIR)
      .filter((f) => /\.json$/.test(f))
      .map((f) => f.replace(/\.json$/, ""))
      .sort();
  } catch (e) {
    return [];
  }
}

// Roll the current log.txt into today's archive. Idempotent per day: if today's
// archive already exists, we merge (append) any lines newer than what's stored
// rather than overwrite, so a restart mid-day never loses entries.
function rotateLog() {
  if (!LOG_ROTATE_ENABLED) return;
  const dateKey = localDate();
  const archiveFile = archivePathFor(dateKey);

  let lines = [];
  try {
    if (fs.existsSync(LOG_FILE)) {
      lines = fs.readFileSync(LOG_FILE, "utf8").split("\n").filter(Boolean);
    }
  } catch (e) {
    /* read failure — nothing to roll */
  }
  if (lines.length === 0) return;

  try {
    fs.mkdirSync(LOG_ARCHIVE_DIR, { recursive: true });
    const archive = { date: dateKey, lines };
    fs.writeFileSync(archiveFile, JSON.stringify(archive, null, 2), "utf8");
    // Clear the live file for the new day (keep the file present).
    fs.writeFileSync(LOG_FILE, "", "utf8");
  } catch (e) {
    console.warn(`⚠️ Could not rotate log archive for ${dateKey}:`, e.message);
  }
}

// Schedule the rotation at the next midnight (and every 24h thereafter).
let rotateTimer = null;
function scheduleRotation() {
  if (!LOG_ROTATE_ENABLED || rotateTimer) return;
  const now = new Date();
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  const delay = next.getTime() - now.getTime();
  rotateTimer = setTimeout(() => {
    rotateLog();
    rotateTimer = null;
    scheduleRotation();
  }, delay);
  rotateTimer.unref?.();
}
scheduleRotation();

// GET /api/log/history?token=... — list archived days
app.get("/api/log/history", requireToken, (req, res) => {
  try {
    res.json({ days: listArchivedDays() });
  } catch (e) {
    res.status(500).json({ error: "Could not list archived logs" });
  }
});

// GET /api/log/day?date=YYYY-MM-DD&token=... — one archived day
app.get("/api/log/day", requireToken, (req, res) => {
  const dateKey = req.query.date;
  const archiveFile = archivePathFor(dateKey);
  if (!archiveFile) {
    return res.status(400).json({ error: "Invalid date (expected YYYY-MM-DD)" });
  }
  try {
    if (!fs.existsSync(archiveFile)) {
      return res.status(404).json({ error: "No archived log for that date" });
    }
    const archive = JSON.parse(fs.readFileSync(archiveFile, "utf8"));
    res.json(archive);
  } catch (e) {
    res.status(500).json({ error: "Could not read archived log" });
  }
});

// ---------------------------------------------------------------------------
// /logs — a small authenticated HTML viewer. Visits /logs directly (basic auth
// via the browser). It then reads the /api/log/* JSON endpoints using the same
// credentials through the in-page form, rendering the daily report plus a list
// of clickable previous-day links.
// ---------------------------------------------------------------------------
const LOGS_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Handi — Logs</title>
<style>
  :root { --bg:#0f1218; --panel:#161b24; --text:#e8edf4; --muted:#8b98a9; --accent:#4da3ff; --bad:#ff6b6b; --ok:#4ade80; }
  * { box-sizing: border-box; }
  body { margin:0; font:15px/1.5 system-ui,-apple-system,segoe ui,Roboto,sans-serif; background:var(--bg); color:var(--text); }
  .wrap { max-width:960px; margin:0 auto; padding:24px 16px 64px; }
  h1 { font-size:1.4rem; margin:0 0 4px; }
  .sub { color:var(--muted); margin:0 0 20px; font-size:.9rem; }
  .card { background:var(--panel); border:1px solid #232a36; border-radius:12px; padding:16px; margin-bottom:16px; }
  .row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:14px; }
  input { flex:1; min-width:200px; background:#0c0f14; color:var(--text); border:1px solid #232a36; border-radius:8px; padding:9px 12px; }
  button { background:var(--accent); color:#04101f; border:none; border-radius:8px; padding:9px 16px; font-weight:600; cursor:pointer; }
  button.ghost { background:transparent; color:var(--text); border:1px solid #2a3342; }
  table { width:100%; border-collapse:collapse; font-size:.92rem; }
  th, td { text-align:left; padding:7px 10px; border-bottom:1px solid #232a36; vertical-align:top; }
  th { color:var(--muted); font-weight:600; font-size:.82rem; text-transform:uppercase; letter-spacing:.03em; }
  .ok { color:var(--ok); }
  .bad { color:var(--bad); }
  .muted { color:var(--muted); }
  a.day { color:var(--accent); text-decoration:none; }
  a.day:hover { text-decoration:underline; }
  .pre { white-space:pre-wrap; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:.82rem; background:#0c0f14; border:1px solid #232a36; border-radius:8px; padding:12px; max-height:60vh; overflow:auto; }
  .err { color:var(--bad); }
</style>
</head>
<body>
<div class="wrap">
  <h1>Handi — Daily Logs</h1>
  <p class="sub">Daily test report + module activity, archived per day.</p>

  <div class="card" id="statusCard">
    <div id="authStatus" class="muted">Loading…</div>
  </div>

  <div class="card" id="historyCard" style="display:none;">
    <h2 style="margin:0 0 12px; font-size:1.1rem;">Previous days</h2>
    <div id="historyList" class="muted">Loading…</div>
  </div>

  <div class="card" id="dayCard" style="display:none;">
    <h2 style="margin:0 0 12px; font-size:1.1rem;" id="dayTitle">Day</h2>
    <div id="dayBody"></div>
  </div>
</div>
<script>
(function () {
  // Recover the secret token from the page URL (?token=...). It must be present
  // for the JSON endpoints to answer. Not stored anywhere else.
  var token = new URLSearchParams(window.location.search).get('token') || '';

  function setStatus(msg, isErr) {
    var el = document.getElementById('authStatus');
    el.textContent = msg || '';
    el.className = isErr ? 'err' : 'muted';
  }

  function tokenQuery(base) {
    var sep = base.indexOf('?') === -1 ? '?' : '&';
    return base + sep + 'token=' + encodeURIComponent(token);
  }

  async function api(path) {
    var res = await fetch(tokenQuery(path));
    if (res.status === 404) throw new Error('Not found (token missing/invalid?)');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function loadHistory() {
    document.getElementById('historyCard').style.display = 'block';
    try {
      var data = await api('/api/log/history');
      var days = (data.days || []).slice().reverse();
      var el = document.getElementById('historyList');
      if (!days.length) { el.innerHTML = 'No archived days yet.'; return; }
      el.innerHTML = '<div>' + days.map(function (d) {
        return '<a class="day" href="#" data-day="' + d + '">' + d + '</a>';
      }).join(' · ') + '</div>';
      el.querySelectorAll('a.day').forEach(function (a) {
        a.addEventListener('click', function (ev) {
          ev.preventDefault();
          loadDay(a.getAttribute('data-day'));
        });
      });
    } catch (e) {
      document.getElementById('historyList').innerHTML = '<span class="err">' + e.message + '</span>';
    }
  }

  function esc(s) {
    return String(s).replace(/[&<>]/g, function (c) { return { '&':'&amp;','<':'&lt;','>':'&gt;' }[c]; });
  }

  async function loadDay(date) {
    document.getElementById('dayCard').style.display = 'block';
    document.getElementById('dayTitle').textContent = date;
    var body = document.getElementById('dayBody');
    body.innerHTML = '<div class="muted">Loading…</div>';
    try {
      var data = await api('/api/log/day?date=' + encodeURIComponent(date));
      var lines = data.lines || [];
      if (!lines.length) { body.innerHTML = '<div class="muted">No entries for this day.</div>'; return; }

      // Parse each JSON log line for a readable table; fall back to raw text.
      var rows = [];
      for (var i = 0; i < lines.length; i++) {
        var entry = null;
        try { entry = JSON.parse(lines[i]); } catch (e) { entry = null; }
        if (entry && typeof entry === 'object' && entry.event) {
          rows.push(entry);
        } else {
          rows.push({ ts:'', level:'', event:'(raw)', details:{ raw: lines[i] } });
        }
      }
      var html = '<table><thead><tr><th>Time</th><th>Event</th><th>Detail</th></tr></thead><tbody>';
      for (var r = 0; r < rows.length; r++) {
        var e = rows[r];
        var ts = e.ts ? e.ts.replace('T', ' ').slice(0, 19) : '';
        var name = esc(e.event);
        var detail = '';
        var d = e.details;
        if (d && typeof d === 'object') {
          if (d.raw) detail = esc(d.raw);
          else detail = esc(JSON.stringify(d));
        }
        html += '<tr><td class="muted">' + esc(ts) + '</td><td>' + name + '</td><td class="muted">' + detail + '</td></tr>';
      }
      html += '</tbody></table>';
      body.innerHTML = html;
    } catch (e) {
      body.innerHTML = '<div class="err">' + esc(e.message) + '</div>';
    }
  }

  // Boot: if no token, show an error; otherwise load history immediately.
  if (!token) {
    setStatus('No token provided — open /logs?token=YOUR_SECRET', true);
  } else {
    setStatus('Connected.', false);
    loadHistory();
  }
})();
</script>
</body>
</html>`;

app.get("/logs", (req, res) => {
  // The viewer page is public. It reads LOG_SECRET_TOKEN from ?token= in its
  // own URL and forwards it to the /api/log/* endpoints (which are token-gated).
  res.type("html").send(LOGS_PAGE);
});

// server.js
const INFOBIP_API_KEY = process.env.INFOBIP_API_KEY || "YOUR_API_KEY";
const INFOBIP_BASE_URL = process.env.INFOBIP_BASE_URL
  ? `https://${process.env.INFOBIP_BASE_URL.replace(/^https?:\/\//, "")}`
  : "https://api.infobip.com";

// -----------------------------------------------------------------------------
// EVENTBRITE (Events module)
// -----------------------------------------------------------------------------
// Eventbrite retired the public /v3/events/search/ discovery endpoint, so the
// module discovers event IDs from Eventbrite's public browse pages (the same
// server-rendered "what's on" pages its own site uses) and then enriches each
// shown event with the official v3 API (price, time, venue, logo) using the
// account's personal OAuth token. The token always stays server-side.

// The simple .env loader at the top never overwrites a variable the hosting
// panel already exports. A stale/invalid panel EVENTBRITE_* value would then
// beat a corrected .env line, so for the Eventbrite keys the .env file wins.
function eventbriteTokenFromEnvFile() {
  try {
    const envRaw = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    const keys = [
      "EVENTBRITE_PRIVATE_KEY",
      "EVENTBRITE_PRIVATE_TOKEN",
      "EVENT_PRIVATE_TOKEN",
      "PERSONAL_OAUTH_TOKEN",
      "EVENTBRITE_PUBLIC_TOKEN",
    ];
    for (const key of keys) {
      const m = envRaw.match(new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, "m"));
      if (!m || m[1] === undefined) continue;
      let val = m[1].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val) return val;
    }
  } catch (e) {
    /* no .env — fall through to process env */
  }
  return "";
}

const EVENTBRITE_ENV_VALUE = eventbriteTokenFromEnvFile();
const EVENTBRITE_TOKEN =
  EVENTBRITE_ENV_VALUE ||
  process.env.EVENTBRITE_PRIVATE_KEY ||
  process.env.EVENTBRITE_PRIVATE_TOKEN ||
  process.env.EVENT_PRIVATE_TOKEN ||
  process.env.PERSONAL_OAUTH_TOKEN ||
  process.env.EVENTBRITE_PUBLIC_TOKEN ||
  "";
const EVENTBRITE_API = "https://www.eventbriteapi.com/v3";
const EVENTBRITE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// Endpoint for WebRTC token generation (audio + video)
app.post("/api/webrtc/token", async (req, res) => {
  const { identity, enableVideo = true } = req.body;

  try {
    const response = await axios({
      method: "POST",
      url: `${INFOBIP_BASE_URL}/webrtc/1/token`,
      headers: {
        Authorization: `App ${INFOBIP_API_KEY}`,
        "Content-Type": "application/json",
      },
      data: {
        identity: identity,
        expiresIn: 3600,
        // Request video capabilities in the token
        capabilities: {
          audio: true,
          video: enableVideo,
        },
      },
    });

    res.json({
      token: response.data.token,
      capabilities: { audio: true, video: enableVideo },
    });
  } catch (error) {
    console.error(
      "Token generation error:",
      error.response?.data || error.message,
    );
    res.status(500).json({ error: "Failed to generate token" });
  }
});

// Endpoint for creating a video conference room (group calls)
app.post("/api/webrtc/room", async (req, res) => {
  const { roomName, identity } = req.body;

  try {
    // First get a token for the room creator
    const tokenResponse = await axios({
      method: "POST",
      url: `${INFOBIP_BASE_URL}/webrtc/1/token`,
      headers: {
        Authorization: `App ${INFOBIP_API_KEY}`,
        "Content-Type": "application/json",
      },
      data: {
        identity: identity,
        expiresIn: 3600,
        capabilities: { audio: true, video: true },
      },
    });

    res.json({
      token: tokenResponse.data.token,
      roomName: roomName || `handi-room-${Date.now()}`,
    });
  } catch (error) {
    console.error(
      "Room creation error:",
      error.response?.data || error.message,
    );
    res.status(500).json({ error: "Failed to create video room" });
  }
});

// ---------------------------------------------------------------------------
// WebRTC contacts API
// ---------------------------------------------------------------------------
// Contacts are persisted server-side in a JSON file (acts as server-side
// local storage) so the browser can read/write them via these endpoints.
const WEBRTC_CONTACTS_FILE =
  process.env.WEBRTC_CONTACTS_FILE || path.join(__dirname, "data", "webrtc-contacts.json");

function readWebrtcContacts() {
  try {
    if (!fs.existsSync(WEBRTC_CONTACTS_FILE)) return {};
    const raw = fs.readFileSync(WEBRTC_CONTACTS_FILE, "utf8");
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    console.warn("Failed to read WebRTC contacts:", e.message);
    return {};
  }
}

function writeWebrtcContacts(data) {
  try {
    fs.mkdirSync(path.dirname(WEBRTC_CONTACTS_FILE), { recursive: true });
    fs.writeFileSync(WEBRTC_CONTACTS_FILE, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch (e) {
    console.warn("Failed to write WebRTC contacts:", e.message);
    return false;
  }
}

function getUserWebrtcContacts(userId) {
  const all = readWebrtcContacts();
  return all[userId] || [];
}

function setUserWebrtcContacts(userId, contacts) {
  const all = readWebrtcContacts();
  all[userId] = contacts;
  writeWebrtcContacts(all);
}

// Validate that a caller identity is in the user's contact list
app.post("/api/webrtc/validate-caller", (req, res) => {
  const { userId, callerIdentity } = req.body || {};
  if (!userId) return res.json({ allowed: false, error: "Missing userId" });
  const contacts = getUserWebrtcContacts(userId);
  const isAllowed = contacts.some(
    (c) => c.webrtcId === callerIdentity || c.phoneNumber === callerIdentity,
  );
  res.json({
    allowed: isAllowed,
    message: isAllowed ? "Caller verified" : "Caller not in contacts",
  });
});

// List a user's WebRTC contacts
app.get("/api/webrtc/contacts/:userId", (req, res) => {
  const { userId } = req.params;
  res.json({ success: true, contacts: getUserWebrtcContacts(userId) });
});

// Add a WebRTC contact
app.post("/api/webrtc/contacts", (req, res) => {
  const { userId, name, webrtcId, phoneNumber } = req.body || {};
  if (!userId) return res.status(400).json({ error: "Missing userId" });
  if (!name && !webrtcId && !phoneNumber) {
    return res.status(400).json({ error: "Missing contact details" });
  }
  const contacts = getUserWebrtcContacts(userId);
  const newContact = {
    id: Date.now(),
    name: name || "",
    webrtcId: webrtcId || "",
    phoneNumber: phoneNumber || "",
  };
  contacts.push(newContact);
  setUserWebrtcContacts(userId, contacts);
  res.json({ success: true, contact: newContact });
});

// Delete a WebRTC contact
app.delete("/api/webrtc/contacts/:userId/:contactId", (req, res) => {
  const { userId, contactId } = req.params;
  const contacts = getUserWebrtcContacts(userId);
  const filtered = contacts.filter((c) => c.id !== parseInt(contactId, 10));
  setUserWebrtcContacts(userId, filtered);
  res.json({ success: true });
});

// Health check for the WebRTC API
app.get("/api/webrtc/health", (req, res) => {
  res.json({
    status: "ok",
    infobipConfigured: !!INFOBIP_API_KEY && INFOBIP_API_KEY !== "YOUR_API_KEY",
    baseUrl: INFOBIP_BASE_URL,
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// WebRTC presence API
// ---------------------------------------------------------------------------
// Anonymous users (no login) register a stable identity + display name so
// others can find them and see whether they're online. Presence is file-backed
// and derived from lastSeen (a user is online if they've heartbeated recently).
const WEBRTC_PRESENCE_FILE =
  process.env.WEBRTC_PRESENCE_FILE ||
  path.join(__dirname, "data", "webrtc-presence.json");
const WEBRTC_PRESENCE_OFFLINE_MS =
  parseInt(process.env.WEBRTC_PRESENCE_OFFLINE_MS, 10) || 45000; // 45s

function readWebrtcPresence() {
  try {
    if (!fs.existsSync(WEBRTC_PRESENCE_FILE)) return {};
    const raw = fs.readFileSync(WEBRTC_PRESENCE_FILE, "utf8");
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    console.warn("Failed to read WebRTC presence:", e.message);
    return {};
  }
}

function writeWebrtcPresence(data) {
  try {
    fs.mkdirSync(path.dirname(WEBRTC_PRESENCE_FILE), { recursive: true });
    fs.writeFileSync(WEBRTC_PRESENCE_FILE, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch (e) {
    console.warn("Failed to write WebRTC presence:", e.message);
    return false;
  }
}

// Register / heartbeat a presence. Returns the full roster.
app.post("/api/webrtc/presence", (req, res) => {
  const { userId, displayName, handle, online } = req.body || {};
  if (!userId) return res.status(400).json({ error: "Missing userId" });

  // Only accept new `handi_<8>` identities. Stale clients sending a legacy
  // `handi_user_<uuid>` id are ignored so old identities never re-enter the
  // roster.
  if (!WEBRTC_IDENTITY_RE.test(String(userId))) {
    return res
      .status(400)
      .json({ error: "Invalid WebRTC identity (expected handi_<8-char>)" });
  }

  const now = Date.now();
  const all = readWebrtcPresence();
  const prev = all[userId] || {};
  const entry = {
    userId,
    handle: handle || prev.handle || "",
    displayName: displayName || handle || prev.displayName || "Anonymous",
    // A client that says it's offline goes offline immediately; otherwise we
    // stamp lastSeen and let the staleness window decide "online".
    lastSeen: now,
    online: online !== false,
    connectedAt: prev.connectedAt || now,
  };
  all[userId] = entry;
  writeWebrtcPresence(all);

  res.json({ success: true, presence: entry, roster: rosterWithStatus(all) });
});

function rosterWithStatus(all) {
  const now = Date.now();
  return Object.values(all)
    .map((p) => {
      const online = p.online !== false && now - p.lastSeen < WEBRTC_PRESENCE_OFFLINE_MS;
      return { ...p, online, lastSeen: p.lastSeen };
    })
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return (b.lastSeen || 0) - (a.lastSeen || 0);
    });
}

// Explicitly mark a presence offline (e.g. on tab close / disconnect).
app.post("/api/webrtc/presence/offline", (req, res) => {
  const { userId } = req.body || {};
  if (!userId) return res.status(400).json({ error: "Missing userId" });
  if (!WEBRTC_IDENTITY_RE.test(String(userId))) {
    return res.json({ success: true });
  }
  const all = readWebrtcPresence();
  if (all[userId]) {
    all[userId].online = false;
    all[userId].lastSeen = Date.now();
    writeWebrtcPresence(all);
  }
  res.json({ success: true });
});

// List the presence roster.
app.get("/api/webrtc/presence", (req, res) => {
  res.json({ success: true, roster: rosterWithStatus(readWebrtcPresence()) });
});

// ---------------------------------------------------------------------------
// WebRTC handles (human-friendly unique names)
// ---------------------------------------------------------------------------
// A handle is a short, unique, human-typable name (e.g. "daz") that a user
// claims as their WebRTC identity. Friends dial each other by handle rather
// than by the opaque handi_user_<uuid>. The handle is what's used as the
// Infobip `identity`, so it must be stable and unique per server.
const WEBRTC_HANDLES_FILE =
  process.env.WEBRTC_HANDLES_FILE ||
  path.join(__dirname, "data", "webrtc-handles.json");
const WEBRTC_HANDLE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/;

function readWebrtcHandles() {
  try {
    if (!fs.existsSync(WEBRTC_HANDLES_FILE)) return {};
    const raw = fs.readFileSync(WEBRTC_HANDLES_FILE, "utf8");
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    console.warn("Failed to read WebRTC handles:", e.message);
    return {};
  }
}

function writeWebrtcHandles(data) {
  try {
    fs.mkdirSync(path.dirname(WEBRTC_HANDLES_FILE), { recursive: true });
    fs.writeFileSync(WEBRTC_HANDLES_FILE, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch (e) {
    console.warn("Failed to write WebRTC handles:", e.message);
    return false;
  }
}

// handles file maps handle -> userId
function findUserIdByHandle(handle) {
  const handles = readWebrtcHandles();
  return handles[handle] || null;
}

function findHandleByUserId(userId) {
  const handles = readWebrtcHandles();
  for (const h in handles) {
    if (handles[h] === userId) return h;
  }
  return null;
}

// Look up a user's current handle.
app.get("/api/webrtc/handle/:userId", (req, res) => {
  const { userId } = req.params;
  res.json({ success: true, handle: findHandleByUserId(userId) || "" });
});

// Claim / reassign a handle for a user.
app.post("/api/webrtc/handle", (req, res) => {
  const { userId, handle } = req.body || {};
  if (!userId) return res.status(400).json({ error: "Missing userId" });
  if (!handle || typeof handle !== "string" || !WEBRTC_HANDLE_RE.test(handle)) {
    return res.status(400).json({
      error:
        "Invalid handle. Use 3-32 characters: letters, numbers, dot, dash, underscore.",
    });
  }

  const normalized = handle.toLowerCase();
  const handles = readWebrtcHandles();
  const owner = handles[normalized];

  // Taken by a different user → reject.
  if (owner && owner !== userId) {
    return res.status(409).json({ error: "That handle is already taken." });
  }

  // Release any previous handle this user held.
  for (const h in handles) {
    if (handles[h] === userId) delete handles[h];
  }
  handles[normalized] = userId;
  writeWebrtcHandles(handles);

  // Reflect the handle in presence so the roster shows a friendly name.
  const presence = readWebrtcPresence();
  if (presence[userId]) {
    presence[userId].handle = normalized;
    presence[userId].displayName = normalized;
    writeWebrtcPresence(presence);
  }

  res.json({ success: true, handle: normalized });
});

// Resolve a handle to a userId (used to confirm a contact's identity).
app.get("/api/webrtc/lookup/:handle", (req, res) => {
  const { handle } = req.params;
  const userId = findUserIdByHandle(handle.toLowerCase());
  res.json({ success: true, handle: handle.toLowerCase(), userId: userId || null });
});

// Endpoint to initiate a Click-to-Call with video fallback
app.post("/api/click-to-call", async (req, res) => {
  const { from, to, videoUrl, text } = req.body;

  try {
    const response = await axios({
      method: "POST",
      url: `${INFOBIP_BASE_URL}/voice/1/advanced`,
      headers: {
        Authorization: `App ${INFOBIP_API_KEY}`,
        "Content-Type": "application/json",
      },
      data: {
        messages: [
          {
            from: from,
            destinations: [{ to: to }],
            text: text || `Please join video call: ${videoUrl}`,
            language: {
              language: "en",
              voice: "female",
            },
          },
        ],
      },
    });

    res.json({ success: true, data: response.data });
  } catch (error) {
    console.error(
      "Click-to-call error:",
      error.response?.data || error.message,
    );
    res.status(500).json({ error: "Failed to initiate call" });
  }
});

// -----------------------------------------------------------------------------
// BUS REALTIME API - GTFS-R TripUpdates + Vehicles + ServiceAlerts
// -----------------------------------------------------------------------------
// The NTA GTFS-R feeds provide:
//   1. TripUpdates — delay predictions per stop per trip
//   2. Vehicles — GPS positions of buses
//   3. ServiceAlerts — planned/unplanned disruptions
//
// A trip is uniquely identified by: trip_id + start_time + start_date
// A StopTimeUpdate has a delay that propagates to subsequent stops
// until the next explicit StopTimeUpdate.
//
// We combine all three feeds to produce accurate ETAs for requested stops.
app.get("/api/bus-realtime", async (req, res) => {
  const now = Date.now();
  const routeId = req.query.route || "19";
  const stopsParam = req.query.stops || "8220DB000092";
  const requestedStopIds = stopsParam.split(",").map((s) => s.trim());
  const forceRefresh = req.query.refresh === "true";

  const REALTIME_CACHE_TTL = 20000;
  const FALLBACK_CACHE_TTL = 60000;
  const cacheKey = `${routeId}|${stopsParam}`;

  // Initialize proto decoder on first request (async, safe to call repeatedly)
  try {
    await gtfsrt.initProto();
  } catch (e) {
    console.error("GTFS-RT proto init failed:", e.message);
  }

  // Check cache
  if (!forceRefresh && cachedData && cachedData._cacheKey === cacheKey) {
    const cacheAge = now - lastFetch;
    const isRealtime = cachedData.stops?.some((s) => s.realtime_data === true);
    const ttl = isRealtime ? REALTIME_CACHE_TTL : FALLBACK_CACHE_TTL;
    if (cacheAge < ttl) return res.json(cachedData);
  }

  // Resolve stop IDs to long form using GTFS + manual mapping
  async function resolveStopIds(requestedIds) {
    const result = {};
    const suffixToLong = {};
    // Build suffix-to-longId map from all GTFS stops
    try {
      const allStops = await gtfsServer.getAllStopIds();
      for (const longId of allStops) {
        const suffix = longId.replace(/^\D+/, "");
        if (suffix && suffix.length >= 4) suffixToLong[suffix] = longId;
      }
    } catch (_) {
      /* GTFS not available, skip suffix map */
    }
    for (const stopId of requestedIds) {
      const info = stopInfo[stopId];
      let lookupId = info?.longId || stopId;
      if (!info?.longId) {
        const suffix = stopId.replace(/^\D+/, "");
        if (suffixToLong[suffix]) lookupId = suffixToLong[suffix];
      }
      let stopName = info?.name || null;
      if (!stopName) {
        try {
          const gtfsStop =
            (await gtfsServer.getStopInfo(lookupId)) ||
            (await gtfsServer.getStopInfo(stopId));
          if (gtfsStop) stopName = gtfsStop.name;
        } catch (_) {
          /* ignore */
        }
      }
      result[lookupId] = {
        stop_name: stopName || lookupId,
        direction: info?.direction || "Unknown",
        stop_id: stopId,
      };
    }
    return result;
  }

  const stops = await resolveStopIds(requestedStopIds);
  const resolvedStopIds = Object.keys(stops);

  // Determine correct directionId from GTFS static data or query param
  const requestedDir =
    req.query.direction != null ? parseInt(req.query.direction) : null;
  for (const sid of resolvedStopIds) {
    const dir = requestedDir ?? (await gtfsServer.getStopDirection(routeId, sid));
    if (dir != null) {
      stops[sid].directionId = dir;
    }
  }

  console.log(`[BUS] route=${routeId} stops=${resolvedStopIds.join(",")}`);

  // Helper: parse a trip_id value, stripping leading zeros etc.
  function normalizeTripId(id) {
    return (id || "").trim();
  }

  // Helper: build a unique trip key from trip_id + start_time + start_date
  function tripKey(trip) {
    if (!trip) return null;
    return `${normalizeTripId(trip.tripId || trip.trip_id)}_${trip.startTime || trip.start_time || ""}_${trip.startDate || trip.start_date || ""}`;
  }

  // Helper: extract short route number from a route id. The NTA realtime feed
  // exposes route ids as "2 223 c b" (space-separated) while the static GTFS
  // uses "2_223_c_b" (underscore-separated); in both the route number is the
  // second token.
  function shortRouteName(apiRouteId) {
    const parts = String(apiRouteId || "")
      .trim()
      .split(/[ _]+/)
      .filter(Boolean);
    return parts.length >= 2 ? parts[1] : String(apiRouteId || "");
  }

  // Helper: compute minutes away from a StopTimeUpdate for a given stop.
  // The delay value (seconds) IS the best-guess arrival time at the stop,
  // as computed by the NTA system. Positive = late, negative = early.
  function computeMinutesAway(update) {
    const arrivalTime = update.arrival?.time;
    const departureTime = update.departure?.time;
    const refTime = arrivalTime || departureTime;

    if (refTime != null) {
      const minutesAway = Math.round(
        (Number(refTime) * 1000 - Date.now()) / 60000,
      );
      if (minutesAway >= -2 && minutesAway <= 120) {
        return { minutes: Math.max(0, minutesAway), method: "absolute" };
      }
    }

    // delay is the primary ETA indicator from the NTA feed
    const delay = update.arrival?.delay ?? update.departure?.delay;
    if (delay != null) {
      const mins = Math.max(1, Math.min(120, Math.round(Math.abs(delay) / 60)));
      return { minutes: mins, method: "delay" };
    }

    return null;
  }

  // Helper: haversine distance between two lat/lon points
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // Helper: check if a trip is on the requested route
  function tripMatchesRoute(trip, routeId) {
    if (!trip) return false;
    return shortRouteName(trip.routeId || trip.route_id) === routeId;
  }

  try {
    // Create a shared axios instance with headers for the GTFS-RT API
    const gtfsAxios = axios.create({
      headers: {
        "x-api-key": API_KEY,
        "Cache-Control": "no-cache",
      },
      httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      timeout: 15000,
    });

    // Fetch both feeds in parallel using protobuf binary
    const [tripRes, vehicleRes] = await Promise.allSettled([
      gtfsrt.fetchGTFSRT(REALTIME_URL, gtfsAxios),
      gtfsrt.fetchGTFSRT(VEHICLES_URL, gtfsAxios),
    ]);

    // --- STEP 1: Build vehicle position lookup by unique trip key ---
    // Map: tripKey -> { vehicleId, lat, lon, bearing, timestamp, headsign }
    const vehicleByTrip = new Map();

    if (vehicleRes.status === "fulfilled" && vehicleRes.value?.entity) {
      for (const entity of vehicleRes.value.entity) {
        if (!entity.vehicle) continue;
        const v = entity.vehicle;
        const trip = v.trip;
        if (!trip || !tripMatchesRoute(trip, routeId)) continue;
        if (!v.position || v.position.latitude == null) continue;

        const key = tripKey(trip);
        if (!key) continue;

        vehicleByTrip.set(key, {
          vehicleId: v.vehicle?.id || entity.id || "unknown",
          lat: v.position.latitude,
          lon: v.position.longitude,
          bearing: v.position.bearing || null,
          timestamp: v.timestamp ? Number(v.timestamp) * 1000 : Date.now(),
          headsign: trip.tripHeadsign || trip.trip_headsign || null,
        });
      }
    }

    // --- STEP 2: Process TripUpdates into predictions per stop ---
    // Map: stopId -> predictions[] (one per unique tripKey)
    const predictionsByStop = new Map();
    for (const sid of resolvedStopIds) predictionsByStop.set(sid, []);

    // Track: stopId -> Set of tripKeys already seen
    const seenTripsPerStop = new Map();
    for (const sid of resolvedStopIds) seenTripsPerStop.set(sid, new Set());

    let hasAnyRealTimeForRoute = false;

    if (tripRes.status === "fulfilled") {
      if (!tripRes.value || !tripRes.value.entity) {
        process.stderr.write("BUS: no entity array in feed\n");
      }
      for (const entity of tripRes.value.entity) {
        if (!entity.tripUpdate) {
          continue;
        }
        const tu = entity.tripUpdate;
        const trip = tu.trip;
        if (!trip) {
          process.stderr.write("BUS: entity has trip_update but no trip\n");
          continue;
        }
        const apiRouteId = trip.routeId || trip.route_id || "";
        const apiShortName = shortRouteName(apiRouteId);
        if (apiShortName !== routeId) continue;

        hasAnyRealTimeForRoute = true;
        const key = tripKey(trip);
        if (!key) continue;

        const updates = tu.stopTimeUpdate || tu.stop_time_update || [];
        process.stderr.write(
          "BUS: trip=" +
            (trip.tripId || trip.trip_id || "") +
            " time=" +
            (trip.startTime || trip.start_time || "") +
            " date=" +
            (trip.startDate || trip.start_date || "") +
            " dir=" +
            (trip.directionId ?? trip.direction_id ?? "") +
            " updates=" +
            updates.length +
            " stopIds=" +
            updates.map((u) => u.stopId || u.stop_id || "?").join(",") +
            "\n",
        );

        // Process stop_time_updates: for each requested stop, find the
        // closest upcoming update from this trip.
        for (const sid of resolvedStopIds) {
          if (!stops[sid]) continue;

          // Filter by stop's direction from GTFS data
          const tripDir = trip.directionId ?? trip.direction_id;
          const stopDir = stops[sid].directionId;
          if (stopDir != null) {
            const dirs = Array.isArray(stopDir) ? stopDir : [stopDir];
            if (tripDir != null && !dirs.includes(tripDir)) continue;
          }

          const seenSet = seenTripsPerStop.get(sid);
          if (seenSet.has(key)) continue;

          // Find the closest upcoming update for this stop
          let bestMinutesAway = Infinity;
          let bestData = null;

          for (const update of updates) {
            if ((update.stopId || update.stop_id) !== sid) continue;
            const result = computeMinutesAway(update);
            if (!result || result.minutes >= bestMinutesAway) continue;
            bestMinutesAway = result.minutes;
            bestData = {
              minutes_away: result.minutes,
              delay: update.arrival?.delay ?? update.departure?.delay,
              source: result.method,
            };
            process.stderr.write(
              "BUS: stop=" +
                (stops[sid]?.stop_name || sid) +
                " delay=" +
                bestData.delay +
                " result=" +
                result.minutes +
                " method=" +
                result.method +
                "\n",
            );
          }

          // No GPS fallback — scheduled departures are accurate enough

          if (bestData) {
            // Check if already have a prediction within 3 min for same stop (different trip)
            const existing = predictionsByStop.get(sid);
            const tooClose = existing.some(
              (p) => Math.abs(p.minutes_away - bestData.minutes_away) < 20,
            );
            if (tooClose) {
              console.log(
                `[TOOCLOSE] Skipping stop=${sid} tripKey=${key} min=${bestData.minutes_away} — within 3min of existing`,
              );
            }
            if (!tooClose) {
              seenSet.add(key);
              const pred = {
                route: routeId,
                minutes_away: bestData.minutes_away,
                arrival_text:
                  bestData.minutes_away <= 1
                    ? "Due"
                    : `${bestData.minutes_away} min${bestData.minutes_away !== 1 ? "s" : ""}`,
                delay: bestData.delay,
                source: bestData.source,
                realtime: true,
                headsign: trip.tripHeadsign || trip.trip_headsign || null,
                vehicle_id: null,
                trip_id: trip.tripId || trip.trip_id || null,
                start_time: trip.startTime || trip.start_time || null,
                start_date: trip.startDate || trip.start_date || null,
                arrival_time: null, // will be set below if available
              };
              // Find the raw arrival.time from the update for debugging
              for (const update of updates) {
                if (
                  (update.stopId || update.stop_id) === sid &&
                  (update.arrival?.time || update.departure?.time)
                ) {
                  pred.arrival_time =
                    update.arrival?.time || update.departure?.time;
                  break;
                }
              }
              predictionsByStop.get(sid).push(pred);

              if ((trip.tripHeadsign || trip.trip_headsign) && stops[sid]) {
                stops[sid].direction = trip.tripHeadsign || trip.trip_headsign;
              }
            }
          }
        }
      }
    }

    // --- STEP 3: Build results ---
    const results = [];
    for (const sid of resolvedStopIds) {
      const stopData = stops[sid];
      let live = predictionsByStop.get(sid) || [];
      let scheduled = await getGenericSchedule(
        routeId,
        sid,
        stopData.direction,
      );

      // Merge: live wins over scheduled for same trip_id
      const seen = new Set(live.map((b) => b.trip_id));
      for (const s of scheduled) {
        if (s.trip_id && !seen.has(s.trip_id)) {
          seen.add(s.trip_id);
          live.push(s);
        }
      }

      live.sort((a, b) => a.minutes_away - b.minutes_away);

      console.log(
        `[RESULT] stop=${sid} live=${predictionsByStop.get(sid)?.length || 0} scheduled=${scheduled.length} final=${live.length}`,
      );

      results.push({
        stop_name: stopData.stop_name,
        direction: stopData.direction,
        stop_id: stopData.stop_id,
        buses: live.slice(0, 4),
        realtime_data: live.some((b) => b.realtime === true),
      });
    }

    const hasAnyRealtimeBuses = results.some((s) =>
      s.buses.some((b) => b.realtime === true),
    );

    const result = {
      success: true,
      last_updated: new Date().toISOString(),
      route: routeId,
      stops: results,
      source: hasAnyRealtimeBuses ? "realtime" : "scheduled",
      _cacheKey: cacheKey,
    };

    cachedData = result;
    lastFetch = now;
    res.json(result);
  } catch (error) {
    console.error("Bus API error:", error.message);
    if (cachedData && cachedData._cacheKey === cacheKey) {
      return res.json(cachedData);
    }
    const results = [];
    for (const [sid, stopData] of Object.entries(stops)) {
      const buses = await getGenericSchedule(routeId, sid, stopData.direction);
      results.push({
        stop_name: stopData.stop_name,
        direction: stopData.direction,
        stop_id: stopData.stop_id,
        buses: buses.slice(0, 4),
        realtime_data: false,
      });
    }
    res.json({
      success: true,
      last_updated: new Date().toISOString(),
      route: routeId,
      stops: results,
      source: "fallback",
      error: error.message,
    });
  }
});

// -----------------------------------------------------------------------------
// BUS VEHICLES - Live GPS positions (used by /api/bus-realtime internally)
// -----------------------------------------------------------------------------
// This endpoint is kept for backward compatibility but is now superseded
// by /api/bus-realtime which combines TripUpdates + Vehicles + ServiceAlerts.
app.get("/api/bus-vehicles", async (req, res) => {
  try {
    const response = await axios.get(VEHICLES_URL, {
      headers: { "x-api-key": API_KEY, "Cache-Control": "no-cache" },
      httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      timeout: 15000,
    });
    res.json(response.data);
  } catch (error) {
    res.json({ error: error.message });
  }
});

// -----------------------------------------------------------------------------
// Proxy for Proton Calendar ICS
// -----------------------------------------------------------------------------
// Proxy for Proton Calendar ICS
app.get("/api/calendar-proxy", async (req, res) => {
  let icsUrl = req.query.url;
  if (!icsUrl) {
    return res.status(400).send("Missing calendar URL");
  }

  // Decode the URL if it was encoded.
  try {
    icsUrl = decodeURIComponent(icsUrl);
  } catch (e) {
    // If decoding fails, use as is
    console.log("URL decoding not needed");
  }

  // Validate the resolved URL before fetching so a malformed link is caught
  // early and reported clearly instead of surfacing as a generic upstream 500.
  let parsed;
  try {
    parsed = new URL(icsUrl);
  } catch (e) {
    return res.status(400).send("Malformed calendar URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return res.status(400).send("Unsupported calendar URL scheme");
  }

  console.log("Fetching calendar from:", icsUrl.substring(0, 100) + "...");

  try {
    const response = await fetch(icsUrl, {
      headers: {
        "User-Agent": "HandiHomepage/1.0",
        Accept: "text/calendar, */*",
      },
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const icsText = await response.text();

    // The upstream responded but did not hand back calendar data — treat it as
    // an invalid link rather than forwarding junk to the browser.
    if (!icsText.includes("BEGIN:VCALENDAR")) {
      return res.status(422).send("Link did not return calendar data");
    }

    res.setHeader("Content-Type", "text/calendar");
    res.send(icsText);
  } catch (err) {
    console.error("Calendar proxy error:", err.message);
    res.status(500).send(`Failed to fetch calendar: ${err.message}`);
  }
});

// -----------------------------------------------------------------------------
// FEED RELAY HELPERS – some feed hosts (e.g. rte.ie) WAF-block this server's
// cloud IP and return 403. We retry through public read-only relay proxies,
// which fetch from their own servers and therefore bypass the IP block.
// The relays are free third-party services; swap or remove them as needed.
// -----------------------------------------------------------------------------
const BLOCKED_DIRECT_HOSTS = ["rte.ie", "streaming.broadcast.radio"];

function blockedHost(feedUrl) {
  try {
    const host = new URL(feedUrl).hostname.toLowerCase();
    return BLOCKED_DIRECT_HOSTS.some(
      (h) => host === h || host.endsWith("." + h),
    )
      ? host
      : null;
  } catch (e) {
    return null;
  }
}

async function attemptFeedFetch(url, headers, timeout, proxy) {
  let response;
  try {
    // Stream mode so we can inspect the upstream content-type before
    // buffering: a live audio/video stream must never be buffered as a feed.
    response = await axios.get(url, {
      responseType: "stream",
      timeout: timeout || 15000,
      headers,
      ...(proxy ? { proxy } : {}),
    });
  } catch (error) {
    const status = error.response ? error.response.status : 502;
    return { ok: false, status, message: error.message };
  }
  if (response.status !== 200) {
    try {
      response.data.destroy();
    } catch (e) {}
    return {
      ok: false,
      status: response.status,
      message: "HTTP " + response.status,
    };
  }
  // Bail out immediately when the upstream is a media stream rather than a
  // feed document — buffering an infinite stream would hang the request.
  const ctype = String(response.headers["content-type"] || "").toLowerCase();
  if (
    ctype &&
    (ctype.startsWith("audio/") ||
      ctype.startsWith("video/") ||
      ctype.indexOf("mpegurl") !== -1 ||
      ctype === "application/octet-stream")
  ) {
    try {
      response.data.destroy();
    } catch (e) {}
    return { ok: false, status: 415, message: "Not a feed (media stream)" };
  }
  try {
    let data = "";
    for await (const chunk of response.data) {
      data += chunk;
    }
    return { ok: true, data };
  } catch (error) {
    const status = error.response ? error.response.status : 502;
    return { ok: false, status, message: error.message };
  }
}

// Relay list: ip : port : username : password
// Credentials come from the host's .env file:
//   PROXY_USERNAME_1 / PROXY_PASSWORD_1  – IPRoyal residential proxy
//   PROXY_USERNAME_2 / PROXY_PASSWORD_2  – backup proxy
function buildRelays(targetUrl) {
  return [
    // Preferred: previous proxy server (fastest in testing).
    {
      name: "proxy 91.193.255.216:12323",
      url: targetUrl,
      proxy: {
        host: "91.193.255.216",
        port: 12323,
        auth: {
          username: process.env.PROXY_USERNAME_2,
          password: process.env.PROXY_PASSWORD_2,
        },
      },
    },
    // Backup: IPRoyal residential proxy (uses its IP, bypassing rte.ie's
    // block on this server's IP).
    {
      name: "IPRoyal residential proxy (geo.iproyal.com:12321)",
      url: targetUrl,
      proxy: {
        host: "geo.iproyal.com",
        port: 12321,
        auth: {
          username: process.env.PROXY_USERNAME_1,
          password: process.env.PROXY_PASSWORD_1,
        },
      },
    },
  ];
}

async function fetchFeedWithRelay(feedUrl, headers) {
  // Relays switched off: try the upstream directly only.
  if (!FEED_RELAY_ENABLED) {
    return attemptFeedFetch(feedUrl, headers);
  }

  // Hosts known to block this server's IP are never fetched directly — go
  // straight to a relay so we don't reach e.g. rte.ie from this IP at all.
  const blocked = blockedHost(feedUrl);
  if (blocked) {
    console.log(`🔄 ${blocked} is IP-blocked for this server; using relay only.`);
  } else {
    const direct = await attemptFeedFetch(feedUrl, headers);
    if (direct.ok) return direct;
    // Definitively not a feed document (e.g. a live audio stream) — don't
    // waste time trying relays; report the same to the caller.
    if (direct.status === 415) return direct;
    console.warn(`⚠️ Direct fetch failed (${direct.message}); trying relays...`);
  }
  for (const relay of buildRelays(feedUrl)) {
    const viaRelay = await attemptFeedFetch(relay.url, headers, 15000, relay.proxy);
    if (viaRelay.ok) {
      console.log("✅ Feed fetched via relay: " + relay.name);
      return viaRelay;
    }
    if (viaRelay.status === 415) {
      console.log("↩️ Upstream is a media stream (not a feed); skipping further relays.");
      return viaRelay;
    }
    console.warn(`⚠️ Relay ${relay.name} failed (${viaRelay.message})`);
  }
  return {
    ok: false,
    status: 502,
    message: "Direct and relay fetches all failed",
  };
}

// Streaming variants of the helpers above — the response body is piped
// through instead of buffered, so live radio streams keep flowing.
async function attemptStreamFetch(url, headers, proxy) {
  try {
    const response = await axios.get(url, {
      responseType: "stream",
      timeout: 20000,
      headers,
      ...(proxy ? { proxy } : {}),
    });
    return { ok: true, data: response };
  } catch (error) {
    const status = error.response ? error.response.status : 502;
    return { ok: false, status, message: error.message };
  }
}

async function fetchStreamWithRelay(streamUrl, headers) {
  if (!FEED_RELAY_ENABLED) {
    return attemptStreamFetch(streamUrl, headers);
  }
  const blocked = blockedHost(streamUrl);
  if (blocked) {
    console.log(`🔊 ${blocked} is IP-blocked for this server; relaying stream.`);
  } else {
    const direct = await attemptStreamFetch(streamUrl, headers);
    if (direct.ok) return direct;
    console.warn(`⚠️ Direct stream fetch failed (${direct.message}); trying relays...`);
  }
  for (const relay of buildRelays(streamUrl)) {
    const viaRelay = await attemptStreamFetch(relay.url, headers, relay.proxy);
    if (viaRelay.ok) {
      console.log("✅ Stream fetched via relay: " + relay.name);
      return viaRelay;
    }
    console.warn(`⚠️ Relay ${relay.name} failed (${viaRelay.message})`);
  }
  return {
    ok: false,
    status: 502,
    message: "Direct and relay stream fetches all failed",
  };
}

// -----------------------------------------------------------------------------
// NEWS API – FIXED with proper User-Agent and error handling
// -----------------------------------------------------------------------------
app.get("/api/news", async (req, res) => {
  const rssUrl = req.query.url || "https://www.thejournal.ie/feed/";
  console.log(`📰 Fetching news from: ${rssUrl}`);
  try {
    const result = await fetchFeedWithRelay(rssUrl, {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "application/rss+xml, application/xml, text/xml, */*",
    });
    if (!result.ok) throw new Error(result.message);
    res.type("application/xml").send(result.data);
    console.log("✅ News feed fetched successfully");
  } catch (error) {
    // Log all available error details for debugging
    console.error("❌ News API error:", error.message);
    if (error.code) {
      console.error("   Code:", error.code); // e.g. ENOTFOUND, ECONNREFUSED, ETIMEDOUT
    }
    if (error.response) {
      console.error("   HTTP Status:", error.response.status);
      console.error("   Headers:", JSON.stringify(error.response.headers));
    } else if (error.request) {
      console.error("   No response received (network/DNS/timeout)");
    }
    if (error.config) {
      console.error("   URL:", error.config.url);
    }

    // Escape user-facing error message to avoid broken XML
    const escapedMessage = String(error.message)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");

    const fallbackXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
<title>News (Fallback)</title>
<description>Unable to fetch live news at this time</description>
<item>
<title>⚠️ Cannot reach RSS feed</title>
<link>#</link>
<description>Error: ${escapedMessage}</description>
<pubDate>${new Date().toUTCString()}</pubDate>
</item>
</channel>
</rss>`;

    // Guard against double-send if headers already sent
    if (res.headersSent) {
      console.error("   ⚠️ Headers already sent, cannot send fallback");
      return;
    }
    try {
      res.type("application/xml").status(200).send(fallbackXml);
    } catch (sendError) {
      console.error("   ⚠️ Failed to send fallback XML:", sendError.message);
    }
  }
});

// -----------------------------------------------------------------------------
// FEED PROXY – fetches an external Atom/RSS feed and returns its raw body with
// the upstream status so clients can fall back when it isn't a 200.
// -----------------------------------------------------------------------------
app.get("/api/feed", async (req, res) => {
  let feedUrl = req.query.url;
  if (!feedUrl) return res.status(400).send("Missing feed URL");
  try {
    feedUrl = decodeURIComponent(feedUrl);
  } catch (e) {}

  console.log(`🖼️ Fetching feed from: ${feedUrl.substring(0, 100)}...`);
  const result = await fetchFeedWithRelay(feedUrl, {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Accept: "application/atom+xml, application/rss+xml, application/xml, text/xml, */*",
  });
  if (result.ok) {
    res.status(200).type("application/xml").send(result.data);
    console.log("✅ Feed fetched successfully");
    return;
  }
  if (result.status === 415) {
    // Expected: the URL is a live audio/video stream, not a feed document.
    // The radio module uses this to fall back to stream playback, so it
    // isn't an error worth alarming in the logs.
    console.log(`↩️ Not a feed (media stream): ${result.message}`);
  } else {
    console.error("❌ Feed proxy error:", result.message, "status:", result.status);
  }
  res.status(result.status || 502).send("Failed to fetch feed: " + result.message);
});

// -----------------------------------------------------------------------------
// NEWS ARTICLE FEATURED-IMAGE – WordPress feeds often carry no per-item image.
// Fetch the article page server-side (CORS blocks the browser from doing it)
// and pull out the featured image: og:image meta first, then the core
// wp-post-image <img>. Results are cached in-memory so refreshes don't
// re-fetch every article page.
// -----------------------------------------------------------------------------
const newsImageCache = new Map(); // pageUrl -> { url, expiresAt }
const NEWS_IMAGE_TTL = 24 * 60 * 60 * 1000;
const NEWS_IMAGE_TTL_NEGATIVE = 6 * 60 * 60 * 1000;

function extractFeaturedImage(html, pageUrl) {
  function abs(u) {
    if (!u) return "";
    try {
      return new URL(u, pageUrl).href;
    } catch (e) {
      return "";
    }
  }
  // 1. og:image meta tag (property can appear in any attribute order).
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  for (const meta of metas) {
    if (!/\bproperty=["']og:image(?:["']|:)/i.test(meta)) continue;
    const m = meta.match(/\bcontent=["']([^"']*)["']/i);
    if (m && m[1]) return abs(m[1].trim());
  }
  // 2. WordPress core featured image: <img class="...wp-post-image...">.
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  for (const img of imgs) {
    if (!/class=["'][^"']*wp-post-image/i.test(img)) continue;
    const src = img.match(/\bsrc=["']([^"']*)["']/i);
    if (src && src[1]) return abs(src[1].trim());
    const srcset = img.match(/\bsrcset=["']([^"']*)["']/i);
    if (srcset && srcset[1]) {
      return abs(srcset[1].split(",")[0].trim().split(/\s+/)[0]);
    }
  }
  return "";
}

app.get("/api/news-image", async (req, res) => {
  const raw = req.query.url;
  if (!raw) return res.status(400).json({ url: "" });
  let pageUrl = raw;
  try {
    pageUrl = decodeURIComponent(raw);
  } catch (e) {}
  // Only http(s) targets — refuse everything else.
  if (!/^https?:\/\//i.test(pageUrl)) return res.status(400).json({ url: "" });

  const cached = newsImageCache.get(pageUrl);
  if (cached && Date.now() < cached.expiresAt) {
    return res.json({ url: cached.url });
  }

  const result = await fetchFeedWithRelay(pageUrl, {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  });

  let url = "";
  if (result.ok && result.data) {
    url = extractFeaturedImage(result.data, pageUrl);
  }
  // Positive results live 24h; negative ones 6h so refreshes don't re-fetch
  // article pages that simply have no featured image.
  newsImageCache.set(pageUrl, {
    url,
    expiresAt: Date.now() + (url ? NEWS_IMAGE_TTL : NEWS_IMAGE_TTL_NEGATIVE),
  });
  if (newsImageCache.size > 5000) newsImageCache.clear();
  res.json({ url });
});

// -----------------------------------------------------------------------------
// TODAY'S FOOTBALL FIXTURES – proxies the API-Football "fixtures?date=…"
// endpoint (Europe/Dublin timezone) and trims each fixture to the fields the
// sports module needs: kickoff time, venue, teams, score and key events.
// The API key stays server-side (never shipped to the browser). Responses are
// cached in-memory so a dashboard polling every minute doesn't burn the API
// quota — tune SPORTS_CACHE_SECONDS in .env (default 300s; the free tier only
// allows ~100 requests/day).
//
// League filtering happens server-side after the fetch: the free API-Sports
// plan rejects league-filtered queries ("Free plans do not have access to
// this season"), so we always fetch the full day and filter by league id here.
// -----------------------------------------------------------------------------
const APISPORTS_BASE = "https://v3.football.api-sports.io";
let sportsCache = { key: "all", at: 0, data: null };

// Pre-match odds are cached per fixture for longer than the fixtures list
// (odds move slowly and each odds request costs one API call per fixture —
// tune SPORTS_ODDS_CACHE_SECONDS in .env, default 1h).
const ODDS_TTL =
  (parseInt(process.env.SPORTS_ODDS_CACHE_SECONDS, 10) || 3600) * 1000;
let oddsCache = {}; // fixtureId -> { at, data }

// Statuses where the match has kicked off / finished — no pre-match odds.
const STARTED_STATUS = new Set([
  "1H", "2H", "HT", "ET", "P", "LIVE", "FT", "AET", "PEN",
  "SUSP", "INT", "ABD", "AWD", "WO",
]);

function isStartedStatus(s) {
  return STARTED_STATUS.has(String(s || "").toUpperCase());
}

// Best odds across all bookmakers for the three match-winner outcomes.
// Returns { home: {odd,bookmaker}, draw: {...}, away: {...} } or null.
async function fetchBestOdds(fixtureId, apiKey) {
  const res = await axios.get(APISPORTS_BASE + "/odds", {
    params: { fixture: fixtureId },
    headers: { "x-apisports-key": apiKey },
    timeout: 12000,
  });
  const body = res.data || {};
  if (!Array.isArray(body.response) || !body.response.length) return null;
  const entry = body.response[0];
  const best = {};
  for (const bm of entry.bookmakers || []) {
    for (const bet of bm.bets || []) {
      // Match Winner (bet id 1) — don't match "Second Half Winner" etc.
      if (bet.id !== 1 && bet.name !== "Match Winner") continue;
      for (const v of bet.values || []) {
        const label = String(v.value || "").toLowerCase();
        const key =
          label === "home" || label === "1"
            ? "home"
            : label === "draw" || label === "x"
              ? "draw"
              : label === "away" || label === "2"
                ? "away"
                : null;
        if (!key) continue;
        const odd = parseFloat(v.odd);
        if (!Number.isFinite(odd) || odd <= 1) continue;
        if (!best[key] || odd > best[key].odd) {
          best[key] = { odd, bookmaker: bm.name || "" };
        }
      }
    }
  }
  return Object.keys(best).length ? best : null;
}

app.get("/api/sports/live", async (req, res) => {
  const apiKey = process.env.APISPORTS_KEY;
  if (!apiKey) {
    return res
      .status(503)
      .json({ error: "not_configured", message: "APISPORTS_KEY not set in .env" });
  }
  const ttlMs =
    (parseInt(process.env.SPORTS_CACHE_SECONDS, 10) || 900) * 1000;
  // Optional league filter (comma-separated API-Football league ids).
  const leaguesParam = String(req.query.leagues || "").trim();
  const cacheKey = leaguesParam || "all";
  let matches;
  if (
    sportsCache.data &&
    sportsCache.key === cacheKey &&
    Date.now() - sportsCache.at < ttlMs
  ) {
    matches = sportsCache.data.matches;
  } else {
    try {
      // "Today" in Irish local time so kickoff times are the local ones.
      const today = new Date().toLocaleDateString("en-CA", {
        timeZone: "Europe/Dublin",
      });
      const upstream = await axios.get(APISPORTS_BASE + "/fixtures", {
        params: { date: today, timezone: "Europe/Dublin" },
        headers: { "x-apisports-key": apiKey },
        timeout: 15000,
      });
      const body = upstream.data || {};
      if (!Array.isArray(body.response)) {
        return res
          .status(502)
          .json({ error: "upstream", message: "Bad upstream response" });
      }
      const wanted = leaguesParam
        ? new Set(
            leaguesParam
              .split(",")
              .map((s) => parseInt(s, 10))
              .filter((n) => Number.isFinite(n)),
          )
        : null;
      matches = body.response.map((f) => ({
        id: f.fixture && f.fixture.id,
        leagueId: f.league && f.league.id,
        league:
          (f.league &&
            (f.league.name +
              (f.league.country ? " · " + f.league.country : ""))) ||
          "",
        leagueLogo: f.league && f.league.logo,
        status: f.fixture && f.fixture.status ? f.fixture.status.short : "",
        minute:
          f.fixture &&
          f.fixture.status &&
          typeof f.fixture.status.elapsed === "number"
            ? f.fixture.status.elapsed
            : null,
        // Kickoff time (HH:MM, Europe/Dublin) — the API echoes local time
        // back because we pass timezone=Europe/Dublin.
        time: f.fixture && f.fixture.date ? f.fixture.date.slice(11, 16) : null,
        venue: (f.fixture && f.fixture.venue && f.fixture.venue.name) || "",
        home: f.teams && f.teams.home ? f.teams.home.name : "",
        homeLogo: f.teams && f.teams.home ? f.teams.home.logo : "",
        away: f.teams && f.teams.away ? f.teams.away.name : "",
        awayLogo: f.teams && f.teams.away ? f.teams.away.logo : "",
        scoreHome: f.goals && typeof f.goals.home === "number" ? f.goals.home : 0,
        scoreAway: f.goals && typeof f.goals.away === "number" ? f.goals.away : 0,
        events: Array.isArray(f.events)
          ? f.events
              .filter(
                (e) =>
                  e &&
                  (e.type === "Goal" || e.type === "Card" || e.type === "Var"),
              )
              .map((e) => ({
                type: e.type,
                detail: e.detail || "",
                time:
                  e.time && typeof e.time.elapsed === "number"
                    ? e.time.elapsed
                    : null,
                team: e.team ? e.team.name : "",
                player: e.player ? e.player.name : "",
              }))
          : [],
      }));
      if (wanted && wanted.size) {
        matches = matches.filter((m) => wanted.has(m.leagueId));
      }
      sportsCache = {
        key: cacheKey,
        at: Date.now(),
        data: { updatedAt: Date.now(), date: today, matches },
      };
    } catch (error) {
      console.error("❌ Sports API error:", error.message);
      return res
        .status(502)
        .json({ error: "upstream", message: error.message });
    }
  }

  // Pre-match odds for the selected leagues only (never for the unfiltered
  // "all games" view — that could be 100+ fixtures and would burn the quota).
  if (leaguesParam) {
    const now = Date.now();
    const stale = matches.filter(
      (m) =>
        m.id &&
        !isStartedStatus(m.status) &&
        (!oddsCache[m.id] || now - oddsCache[m.id].at >= ODDS_TTL),
    );
    // Cap the number of odds fetches per refresh.
    await Promise.allSettled(
      stale.slice(0, 20).map(async (m) => {
        try {
          const odds = await fetchBestOdds(m.id, apiKey);
          if (odds) oddsCache[m.id] = { at: Date.now(), data: odds };
        } catch (e) {
          /* keep whatever we had */
        }
      }),
    );
    matches = matches.map((m) => ({
      ...m,
      odds: oddsCache[m.id] ? oddsCache[m.id].data : null,
    }));
  }

  res.json({ ...sportsCache.data, matches });
});
// AUDIO STREAM PROXY – lets the Radio module play IP/geo-blocked streams
// (e.g. rte.ie) by piping them through the same relay logic as feeds. The
// upstream content-type (and icy metadata) headers are forwarded so the
// browser <audio> element can play the stream.
// -----------------------------------------------------------------------------
app.get("/api/stream", async (req, res) => {
  let streamUrl = req.query.url;
  if (!streamUrl) return res.status(400).send("Missing stream URL");
  try {
    streamUrl = decodeURIComponent(streamUrl);
  } catch (e) {}

  console.log(`🔊 Proxying stream from: ${streamUrl.substring(0, 100)}...`);
  const result = await fetchStreamWithRelay(streamUrl, {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Accept: "audio/mpeg, audio/aac, audio/x-mpegurl, audio/*;q=0.9, */*;q=0.8",
    "Icy-MetaData": "1",
  });
  if (!result.ok) {
    console.error("❌ Stream proxy error:", result.message, "status:", result.status);
    res.status(result.status || 502).send("Failed to proxy stream: " + result.message);
    return;
  }
  const upstream = result.data;
  res.status(200).set({
    "Content-Type": upstream.headers["content-type"] || "audio/mpeg",
    "Cache-Control": "no-cache, no-store",
    "Access-Control-Allow-Origin": "*",
  });
  // Forward icy-metadata (song titles) when the upstream provides it.
  if (upstream.headers["icy-metaint"]) {
    res.set("Icy-MetaInt", upstream.headers["icy-metaint"]);
  }
  upstream.data.on("error", function () {
    try {
      res.end();
    } catch (e) {}
  });
  upstream.data.pipe(res);
  // Stop pulling from the upstream when the client disconnects.
  res.on("close", function () {
    if (!res.writableEnded) {
      try {
        upstream.data.destroy();
      } catch (e) {}
    }
  });
});

// -----------------------------------------------------------------------------
// EVENTBRITE EVENTS – /api/events
// -----------------------------------------------------------------------------
// Eventbrite retired the public /v3/events/search/ discovery endpoint, so the
// module finds upcoming events by reading Eventbrite's own public browse pages
// (the server-rendered "/d/..." "what's on" pages) and pulls the structured
// JSON-LD event list out of them. Each event that will actually be shown is
// then enriched with the official v3 events/{id} API (exact start time, venue,
// logo and ticket price) using the account's personal OAuth token, which never
// leaves the server. Pages and details are cached in memory so dashboard
// refreshes don't hammer Eventbrite.

const ebDetailDiagnostics = new Map(); // event id -> last error (debug aid)
// slugs (all verified to exist, e.g. /d/ireland--cork/music/).
const EVENTBRITE_TOPIC_SLUGS = {
  music: "music",
  arts: "performing-arts",
  film: "film",
  food: "food-and-drink",
  community: "community",
  family: "family-education",
  sports: "sports-fitness",
  seasonal: "seasonal-holiday",
  charity: "charity-causes",
  travel: "travel-outdoor",
};

// Eventbrite's /d/ URLs spell out country names rather than using ISO codes.
const EVENTBRITE_COUNTRY_SLUGS = {
  IE: "ireland",
  GB: "united-kingdom",
  US: "united-states",
  FR: "france",
  DE: "germany",
  ES: "spain",
  IT: "italy",
  NL: "netherlands",
  BE: "belgium",
  AT: "austria",
  CH: "switzerland",
  DK: "denmark",
  SE: "sweden",
  NO: "norway",
  FI: "finland",
  PL: "poland",
  PT: "portugal",
  AU: "australia",
  NZ: "new-zealand",
  CA: "canada",
};

const ebPageCache = new Map(); // page URL -> { html, at }
const ebDetailCache = new Map(); // event id -> { data, at }  (data may be null)
const ebBrowseCache = new Map(); // location|type -> { events, at }
const ebPlaceCache = new Map(); // location text -> { place, at }
const EB_PAGE_TTL = 20 * 60 * 1000;
const EB_DETAIL_TTL = 6 * 60 * 60 * 1000;
const EB_DETAIL_NEG_TTL = 5 * 60 * 1000;
const EB_BROWSE_TTL = 10 * 60 * 1000;
const EB_PLACE_TTL = 24 * 60 * 60 * 1000;

function cacheGet(map, key, ttl) {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  if (hit) map.delete(key);
  return undefined;
}
function cacheSet(map, key, value, maxEntries) {
  map.set(key, { value, at: Date.now() });
  if (map.size > (maxEntries || 200)) {
    const first = map.keys().next().value;
    map.delete(first);
  }
}

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

// Turn a free-text location into the pieces Eventbrite's /d/ URLs need. The
// city is canonicalised through Open-Meteo so "Cork city" -> Cork, "Gaillimh"
// -> Galway etc., which makes the browse-page slug much more likely to exist.
async function resolveEventbritePlace(text) {
  const key = String(text || "").trim().toLowerCase();
  if (!key) return null;
  const cached = cacheGet(ebPlaceCache, key, EB_PLACE_TTL);
  if (cached) return cached;
  let place = null;
  try {
    const geo = await axios.get(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(key)}&count=1&language=en&format=json`,
      { timeout: 8000 },
    );
    const result =
      geo.data && Array.isArray(geo.data.results) ? geo.data.results[0] : null;
    if (result && result.name) {
      const countryCode = String(result.country_code || "IE").toUpperCase();
      place = {
        label: result.name,
        countrySlug:
          EVENTBRITE_COUNTRY_SLUGS[countryCode] ||
          slugify(countryCode) ||
          "ireland",
        citySlug: slugify(result.name),
        lat: Number.isFinite(Number(result.latitude))
          ? Number(result.latitude)
          : null,
        lon: Number.isFinite(Number(result.longitude))
          ? Number(result.longitude)
          : null,
      };
    }
  } catch (e) {
    /* offline — fall back below */
  }
  if (!place) {
    // Last resort: treat the text as the slug itself (e.g. "cork").
    place = {
      label: text,
      countrySlug: "ireland",
      citySlug: slugify(text),
    };
  }
  cacheSet(ebPlaceCache, key, place);
  return place;
}

// Robustly extract the window.__SERVER_DATA__ JSON blob (brace counting, so a
// "};" inside a string can't truncate it).
function extractServerData(html) {
  const marker = "__SERVER_DATA__";
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const open = html.indexOf("{", start);
  if (open < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = open; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return html.slice(open, i + 1);
    }
  }
  return null;
}

function collectItemListEvents(root, out) {
  out = out || [];
  if (Array.isArray(root)) {
    for (const child of root) collectItemListEvents(child, out);
    return out;
  }
  if (root && typeof root === "object") {
    if (root["@type"] === "ItemList" && Array.isArray(root.itemListElement)) {
      for (const el of root.itemListElement) {
        const item = el && el.item;
        if (item && item["@type"] === "Event") out.push(item);
      }
    }
    for (const k of Object.keys(root)) {
      const v = root[k];
      if (v && typeof v === "object") collectItemListEvents(v, out);
    }
  }
  return out;
}

function eventIdFromUrl(url) {
  const m = String(url || "").match(/(\d{8,})\b/);
  return m ? m[1] : "";
}

function eventListFromJsonld(doc) {
  const raw = collectItemListEvents(doc);
  const seen = new Set();
  const list = [];
  for (const ev of raw) {
    const id = eventIdFromUrl(ev.url);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const loc = ev.location || {};
    const addr = loc.address || {};
    list.push({
      id,
      name: ev.name || "",
      url: ev.url || "",
      image: ev.image || "",
      description: ev.description || "",
      startDate: ev.startDate || "",
      endDate: ev.endDate || "",
      venueName: loc.name || "",
      venueCity: addr.addressLocality || "",
      venueLat: loc.geo ? Number(loc.geo.latitude) : null,
      venueLon: loc.geo ? Number(loc.geo.longitude) : null,
    });
  }
  return list;
}

async function fetchEventbritePage(url) {
  const cached = cacheGet(ebPageCache, url, EB_PAGE_TTL);
  if (cached) return cached;
  try {
    const resp = await axios.get(url, {
      timeout: 20000,
      maxRedirects: 5,
      headers: {
        "User-Agent": EVENTBRITE_UA,
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      },
    });
    if (resp.status !== 200 || typeof resp.data !== "string") return null;
    cacheSet(ebPageCache, url, resp.data);
    return resp.data;
  } catch (e) {
    console.warn(`⚠️ Eventbrite browse fetch failed (${url}): ${e.message}`);
    return null;
  }
}

// Try the possible /d/ URLs for a place + topic until one yields events.
async function discoverEventbriteEvents(locationText, typeKey) {
  const place = await resolveEventbritePlace(locationText);
  const topic = EVENTBRITE_TOPIC_SLUGS[typeKey];
  const candidates = [];
  if (place && place.countrySlug && place.citySlug) {
    const dashed = `${place.countrySlug}--${place.citySlug}`;
    if (topic) candidates.push(`https://www.eventbrite.com/d/${dashed}/${topic}/`);
    candidates.push(`https://www.eventbrite.com/d/${dashed}/events/`);
    if (topic)
      candidates.push(
        `https://www.eventbrite.com/d/${place.countrySlug}/${place.citySlug}/${topic}/`,
      );
    candidates.push(
      `https://www.eventbrite.com/d/${place.countrySlug}/events/?q=${encodeURIComponent(place.label || locationText)}`,
    );
  } else {
    // Unknown place — default to the Cork/Ireland directory.
    if (topic) candidates.push(`https://www.eventbrite.com/d/ireland--cork/${topic}/`);
    candidates.push("https://www.eventbrite.com/d/ireland--cork/events/");
  }
  for (const url of candidates) {
    const html = await fetchEventbritePage(url);
    if (!html) continue;
    try {
      const blob = extractServerData(html);
      if (!blob) continue;
      const doc = JSON.parse(blob);
      const events = eventListFromJsonld(doc);
      if (events.length) return events;
    } catch (e) {
      /* try the next candidate */
    }
  }
  return [];
}

// Official enrichment: price, exact start time, venue, high-res logo.
async function fetchEventbriteDetail(id) {
  if (!EVENTBRITE_TOKEN) return null;
  const cached = cacheGet(ebDetailCache, id, EB_DETAIL_TTL);
  if (cached !== undefined) return cached;
  try {
    const resp = await axios.get(
      `${EVENTBRITE_API}/events/${id}/?expand=venue,logo,ticket_availability,ticket_classes`,
      {
        timeout: 12000,
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        headers: {
          Authorization: `Bearer ${EVENTBRITE_TOKEN}`,
          Accept: "application/json",
        },
      },
    );
    const data = resp.data;
    cacheSet(ebDetailCache, id, data, 4000);
    return data;
  } catch (e) {
    const status = e.response && e.response.status;
    // 429/403/404 — don't cache for long; the caller falls back to list data.
    cacheSet(ebDetailCache, id, null, 4000);
    ebDetailDiagnostics.set(id, {
      status: status || null,
      message: String((status ? "HTTP " + status : e.code) || e.message).slice(0, 160),
      at: Date.now(),
    });
    if (ebDetailDiagnostics.size > 200) {
      const first = ebDetailDiagnostics.keys().next().value;
      ebDetailDiagnostics.delete(first);
    }
    return null;
  }
}

const CURRENCY_SYMBOLS = {
  EUR: "€",
  GBP: "£",
  USD: "$",
  CAD: "$",
  AUD: "$",
  NZD: "$",
  CHF: "CHF ",
  SEK: "SEK ",
  NOK: "NOK ",
  DKK: "kr ",
  PLN: "zł",
  CZK: "Kč",
};

// Straight-line (haversine) distance in km — module scope so the events
// travel-distance filter can use it (the bus route has its own nested copy).
function eventDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function formatMoney(value, currency, prefix) {
  const sym = CURRENCY_SYMBOLS[currency] || `${currency} `;
  const v = Number(value);
  const whole = Number.isFinite(v) && Math.round(v) === v;
  return (prefix || "") + sym + (whole ? v.toFixed(0) : v.toFixed(2));
}

function eventbritePrice(detail) {
  if (!detail) return "";
  if (detail.is_free) return "Free";
  const classes = Array.isArray(detail.ticket_classes)
    ? detail.ticket_classes
    : [];
  let best = null; // { value, display, free }
  for (const c of classes) {
    if (c.on_sale_status === "SOLD_OUT" && c.free !== true) continue;
    if (c.free) {
      if (!best) best = { value: 0, free: true };
      continue;
    }
    if (c.cost && c.cost.major_value != null) {
      const v = parseFloat(c.cost.major_value);
      if (Number.isFinite(v) && v >= 0) {
        if (!best || best.value === 0 || (v > 0 && v < best.value))
          best = { value: v, display: c.cost.display || "" };
      }
    }
  }
  if (best) {
    if (best.free || best.value === 0) return "Free";
    if (best.display) {
      // "€5.00" -> "€5"; keep it clean for the elderly-optimised UI.
      const m = best.display.match(/^(\D*)([\d.,]+)\s*([A-Z]{3})?$/);
      if (m && m[2]) {
        const num = parseFloat(m[2].replace(",", "."));
        if (Number.isFinite(num)) {
          const sym =
            (m[1] && m[1].trim()) ||
            CURRENCY_SYMBOLS[detail.currency] ||
            "";
          return "From " + sym + (Math.round(num) === num ? num.toFixed(0) : num.toFixed(2));
        }
      }
      return "From " + best.display;
    }
    return "From " + formatMoney(best.value, detail.currency);
  }
  // Fall back to ticket_availability when there are no ticket classes.
  const ta = detail.ticket_availability;
  if (ta) {
    const mp = ta.minimum_ticket_price;
    if (mp && mp.major_value != null && parseFloat(mp.major_value) > 0) {
      return "From " + formatMoney(parseFloat(mp.major_value), mp.currency);
    }
    if (ta.has_available_tickets) return "Free";
  }
  return "";
}

function mapEventbriteEvent(listItem, detail) {
  const e = {
    id: listItem.id,
    name: listItem.name,
    url: listItem.url,
    image: "",
    description: "",
    start: {},
    end: {},
    venueName: listItem.venueName,
    venueCity: listItem.venueCity,
    venueLat: listItem.venueLat ?? null,
    venueLon: listItem.venueLon ?? null,
    price: "",
    isFree: false,
    currency: "",
  };
  if (detail) {
    const logo =
      detail.logo && detail.logo.original && detail.logo.original.url
        ? detail.logo.original.url
        : detail.logo && detail.logo.url
          ? detail.logo.url
          : "";
    e.image = logo || listItem.image;
    e.description = (detail.summary || detail.description?.text || "").replace(
      /\s+/g,
      " ",
    );
    e.start = detail.start || {};
    e.end = detail.end || {};
    if (detail.venue) {
      e.venueName = detail.venue.name || e.venueName;
      e.venueCity =
        (detail.venue.address && detail.venue.address.city) || e.venueCity;
      e.venueLat = Number.isFinite(Number(detail.venue.latitude))
        ? Number(detail.venue.latitude)
        : e.venueLat;
      e.venueLon = Number.isFinite(Number(detail.venue.longitude))
        ? Number(detail.venue.longitude)
        : e.venueLon;
    }
    e.price = eventbritePrice(detail);
    e.isFree = detail.is_free === true;
    e.currency = detail.currency || "";
  } else {
    e.image = listItem.image;
    e.description = String(listItem.description || "").replace(/\s+/g, " ");
    e.start = { local: listItem.startDate || "" };
    e.end = { local: listItem.endDate || "" };
  }
  return e;
}

app.get("/api/events", async (req, res) => {
  const location = String(req.query.location || "").trim() || "cork";
  const type = String(req.query.type || "").trim().toLowerCase();
  const rawDistance = parseFloat(String(req.query.distance || "").trim());
  const distance = Number.isFinite(rawDistance) && rawDistance > 0 ? rawDistance : null;
  const limit = Math.min(parseInt(req.query.limit, 10) || 12, 30);
  const cacheKey = `${location.toLowerCase()}|${type}|${distance || ""}`;

  const cached = cacheGet(ebBrowseCache, cacheKey, EB_BROWSE_TTL);
  if (cached) return res.json(cached);

  if (!EVENTBRITE_TOKEN) {
    return res.status(503).json({
      error: "not_configured",
      message: "Eventbrite token not set in .env (EVENTBRITE_PRIVATE_TOKEN)",
    });
  }

  try {
    // Multi-select: type may be a comma list (e.g. "music,food"). Each known
    // key is fetched from its own browse topic and the results are merged &
    // de-duplicated. No/unknown keys fall back to the unfiltered browse page.
    const typeKeys = String(type || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => EVENTBRITE_TOPIC_SLUGS[s]);

    let listItems;
    if (typeKeys.length <= 1) {
      listItems = await discoverEventbriteEvents(
        location,
        typeKeys.length ? typeKeys[0] : "",
      );
    } else {
      const lists = await Promise.all(
        typeKeys.map((k) => discoverEventbriteEvents(location, k)),
      );
      const seen = new Set();
      listItems = [];
      for (const list of lists) {
        for (const item of list) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            listItems.push(item);
          }
        }
      }
      // Browse pages are date-ordered per topic; re-sort the merged set so
      // the soonest events come first across categories.
      listItems.sort((a, b) =>
        String(a.startDate || "").localeCompare(String(b.startDate || "")),
      );
    }

    // Fetch extra candidates when a travel-distance filter is set so there
    // are enough events left after removing the ones outside the radius.
    const candidateCount = distance
      ? Math.min(listItems.length, 30)
      : Math.min(listItems.length, limit);
    const shown = listItems.slice(0, candidateCount);
    const details = await Promise.all(
      shown.map((it) => fetchEventbriteDetail(it.id)),
    );
    let events = shown.map((it, i) => mapEventbriteEvent(it, details[i]));

    if (distance) {
      const place = await resolveEventbritePlace(location);
      if (
        place &&
        Number.isFinite(place.lat) &&
        Number.isFinite(place.lon)
      ) {
        events = events.filter((ev) => {
          // Events without venue coordinates can't be measured — keep them.
          if (!Number.isFinite(ev.venueLat) || !Number.isFinite(ev.venueLon))
            return true;
          return (
            eventDistanceKm(place.lat, place.lon, ev.venueLat, ev.venueLon) <=
            distance
          );
        });
      }
    }
    events = events.slice(0, limit);
    const payload = {
      events,
      count: events.length,
      location: { query: location, type, distance: distance || null },
      fetchedAt: new Date().toISOString(),
      provider: "eventbrite",
    };
    // Enrichment failures (e.g. bad token) — visible for debugging; the
    // dashboard ignores them and simply shows the browse-list fields.
    if (ebDetailDiagnostics.size) {
      const tok = String(EVENTBRITE_TOKEN || "");
      payload.enrichmentWarnings = Array.from(ebDetailDiagnostics.entries())
        .slice(-5)
        .map(([id, diag]) => ({ id, ...diag }));
      payload.tokenHint = {
        len: tok.length,
        prefix: tok.slice(0, 4),
        looksLikePlaceholder:
          tok === "PERSONAL_OAUTH_TOKEN" ||
          tok.includes("your_eventbrite") ||
          /\s/.test(tok) ||
          (tok.startsWith('"') && tok.endsWith('"')),
      };
    }
    cacheSet(ebBrowseCache, cacheKey, payload);
    res.json(payload);
  } catch (e) {
    console.error("❌ Eventbrite events error:", e.message);
    if (!res.headersSent) res.status(502).json({ error: e.message });
  }
});

// -----------------------------------------------------------------------------
// HEALTH CHECK
// -----------------------------------------------------------------------------
// -----------------------------------------------------------------------------
// BUS API v2 (node-gtfs library)
// -----------------------------------------------------------------------------

// Get all available routes
app.get("/api/bus/v2/routes", async (req, res) => {
  try {
    const routes = await gtfsServer.getAllRoutes();
    res.json({ routes });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Get all stops for a specific route
app.get("/api/bus/v2/stops", async (req, res) => {
  const routeId = req.query.route_id;
  if (!routeId) return res.status(400).json({ error: "route_id required" });
  try {
    const stops = await gtfsServer.getRouteStops(routeId);
    res.json({ stops });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Get upcoming departures for a stop on a route
app.get("/api/bus/v2/departures", async (req, res) => {
  const { route_id, stop_id, limit } = req.query;
  if (!route_id || !stop_id) {
    return res.status(400).json({ error: "route_id and stop_id required" });
  }
  try {
    const departures = await gtfsServer.getUpcomingDepartures(
      route_id,
      stop_id,
      parseInt(limit) || 3,
    );
    res.json({ departures });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Scheduled journey durations (seconds) for a list of trips between two stops.
// Returns { journeys: { trip_id: seconds|null } }.
app.get("/api/bus/v2/journeys", async (req, res) => {
  const { trips, from, to } = req.query;
  if (!trips || !from) {
    return res.status(400).json({ error: "trips and from required" });
  }
  const tripIds = String(trips)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    const journeys = {};
    await Promise.all(
      tripIds.map(async (tripId) => {
        journeys[tripId] = await gtfsServer.getTripJourneySeconds(
          tripId,
          from,
          to || null,
        );
      }),
    );
    res.json({ journeys });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/bus/v2/route-journey", async (req, res) => {
  const { route_id, from, to } = req.query;
  if (!route_id || !from) {
    return res.status(400).json({ error: "route_id and from required" });
  }
  try {
    const journey_seconds = await gtfsServer.getRouteJourneySeconds(
      route_id,
      from,
      to || null,
    );
    res.json({ journey_seconds });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// -----------------------------------------------------------------------------
// AI ASSIST (server-side, used only when necessary — e.g. reading a screenshot)
// -----------------------------------------------------------------------------
// The on-device module (modules/ai) is fully offline. These endpoints are a
// thin escape hatch for tasks the small local model cannot do, chiefly OCR of
// an error screenshot. They call OpenAI only when a client explicitly sends a
// request here; nothing leaves the device otherwise.
//
// Configure via .env:
//   OPENAI_API_KEY=...            (required)
//   OPENAI_BASE_URL=...           (optional, defaults to api.openai.com/v1)
//   OPENAI_VISION_MODEL=gpt-4o-mini (optional, defaults to gpt-4o-mini)
// -----------------------------------------------------------------------------
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_BASE_URL =
  process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
const OPENAI_VISION_MODEL = process.env.OPENAI_VISION_MODEL || "gpt-4o-mini";

function openaiConfigured() {
  return !!OPENAI_API_KEY;
}

// -----------------------------------------------------------------------------
// AI OCR — read an error screenshot and describe/explain it for a senior user.
// Request:  POST /api/ai/ocr  { image: "<base64 data URL or raw base64>" }
// Response: { text, reply }  where `reply` is a plain-language explanation.
// Returns 503 when OPENAI_API_KEY is not configured, and 400 on a missing body.
// -----------------------------------------------------------------------------
app.post(
  "/api/ai/ocr",
  express.json({ limit: "10mb" }),
  async (req, res) => {
    if (!openaiConfigured()) {
      return res
        .status(503)
        .json({ error: "not_configured", message: "OPENAI_API_KEY not set in .env" });
    }

    const image = req.body && req.body.image;
    if (!image || typeof image !== "string") {
      return res.status(400).json({ error: "bad_request", message: "Missing image" });
    }

    // Accept either a data URL (data:image/png;base64,...) or raw base64.
    const m = image.match(/^data:([^;]+);base64,(.*)$/s);
    const dataUrl = m ? `data:${m[1]};base64,${m[2]}` : `data:image/png;base64,${image}`;

    const prompt =
      "You are a friendly, patient technology helper for Irish seniors. " +
      "Read the text in this screenshot of an error or screen. " +
      "1) First, say in one short, plain sentence what the screen is showing. " +
      "2) Then give simple, step-by-step advice on what to do next, " +
      "in plain, friendly English with no jargon. Be patient and reassuring, " +
      "and give each instruction clearly, one at a time.";

    try {
      const upstream = await axios.post(
        `${OPENAI_BASE_URL}/chat/completions`,
        {
          model: OPENAI_VISION_MODEL,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "image_url", image_url: { url: dataUrl } },
              ],
            },
          ],
          max_tokens: 400,
        },
        {
          headers: {
            Authorization: `Bearer ${OPENAI_API_KEY}`,
            "Content-Type": "application/json",
          },
          timeout: 30000,
        },
      );

      const reply =
        (upstream.data &&
          upstream.data.choices &&
          upstream.data.choices[0] &&
          upstream.data.choices[0].message &&
          upstream.data.choices[0].message.content) ||
        "";

      logWrite(2, "ai_ocr", { ok: true });
      res.json({ text: String(reply).trim(), reply: String(reply).trim() });
    } catch (e) {
      console.error("AI OCR failed:", e.response?.data || e.message);
      logWrite(1, "ai_ocr", { ok: false, error: e.response?.status || "error" });
      res.status(502).json({
        error: "upstream_failed",
        message: "Could not read the screenshot at this time.",
      });
    }
  },
);

// -----------------------------------------------------------------------------
// AI CHAT (server tier) — the "versatile" option for capable devices. Mirrors
// the on-device chat but routes through OpenAI for accurate, nuanced answers.
// Request:  POST /api/ai/chat  { messages: [{role, content}], question? }
// Response: { reply }
// -----------------------------------------------------------------------------
app.post(
  "/api/ai/chat",
  express.json({ limit: "1mb" }),
  async (req, res) => {
    if (!openaiConfigured()) {
      return res
        .status(503)
        .json({ error: "not_configured", message: "OPENAI_API_KEY not set in .env" });
    }

    let messages = (req.body && req.body.messages) || [];
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "bad_request", message: "Missing messages" });
    }

    // Trim history so only the recent exchange is kept (keep it short/cheap).
    messages = messages.slice(-12);

    const system = {
      role: "system",
      content:
        "You are a friendly, patient technology helper for Irish seniors. " +
        "Your only job is to help them solve everyday technical problems. " +
        "Always use plain, simple English with no jargon. " +
        "Always explain things step by step, one clear instruction at a time. " +
        "Always be patient, kind and reassuring, and never make the person feel stupid. " +
        "Break long answers into short, numbered steps. " +
        "Avoid assuming prior knowledge; spell out exactly what to tap or click. " +
        "If you are unsure, say so gently and suggest checking the official website " +
        "or asking a family member or friend for help.",
    };

    try {
      const upstream = await axios.post(
        `${OPENAI_BASE_URL}/chat/completions`,
        {
          model: process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini",
          messages: [system, ...messages],
          max_tokens: 500,
          temperature: 0.6,
        },
        {
          headers: {
            Authorization: `Bearer ${OPENAI_API_KEY}`,
            "Content-Type": "application/json",
          },
          timeout: 30000,
        },
      );

      const reply =
        (upstream.data &&
          upstream.data.choices &&
          upstream.data.choices[0] &&
          upstream.data.choices[0].message &&
          upstream.data.choices[0].message.content) ||
        "";

      logWrite(2, "ai_chat", { ok: true, messages: messages.length });
      res.json({ reply: String(reply).trim() });
    } catch (e) {
      console.error("AI chat failed:", e.response?.data || e.message);
      logWrite(1, "ai_chat", { ok: false, error: e.response?.status || "error" });
      res.status(502).json({
        error: "upstream_failed",
        message: "Could not get a reply at this time.",
      });
    }
  },
);

// -----------------------------------------------------------------------------
// SUBSCRIPTION STATUS (Stripe)
// -----------------------------------------------------------------------------
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "";

const stripe = STRIPE_SECRET_KEY ? require("stripe")(STRIPE_SECRET_KEY) : null;


// Stripe success — lookup session and return subscription ID
app.get("/api/stripe/session", async (req, res) => {
  if (!stripe) return res.status(500).json({ error: "Stripe not configured" });

  const sessionId = req.query.session_id;
  if (!sessionId) return res.status(400).json({ error: "Missing session_id" });

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    res.json({
      subscription_id: session.subscription,
      customer: session.customer,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/subscription/status", async (req, res) => {
  // Dev mode — always premium
  const host = req.get("host") || "";
  if (host.includes("localhost") || host.includes("127.0.0.1")) {
    return res.json({ premium: true, expiry: null, dev: true });
  }

  const subId = req.query.subscription_id;
  if (!subId) return res.json({ premium: false });

  if (!STRIPE_SECRET_KEY) {
    console.warn("Stripe not configured — returning premium=false");
    return res.json({ premium: false });
  }

  try {
    // Use raw REST API — Stripe SDK has a date-parsing bug on some subscriptions
    const resp = await axios.get(
      `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(subId)}`,
      {
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
        },
      },
    );
    const sub = resp.data;
    const status = sub.status;
    const endTimestamp = sub.current_period_end || sub.trial_end || null;
    res.json({
      premium: status === "active" || status === "trialing",
      expiry: endTimestamp ? new Date(endTimestamp * 1000).toISOString() : null,
      status: status,
    });
  } catch (e) {
    console.error(
      "Stripe subscription check failed:",
      e.response?.data || e.message,
    );
    res.json({ premium: false });
  }
});

// -----------------------------------------------------------------------------
// START SERVER
// -----------------------------------------------------------------------------
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Server running on port ${PORT}`);
  console.log(`🚌 Bus API v2: /api/bus/v2/*`);
  console.log(`📰 News API: /api/news?url=...`);
  console.log(`❤️ Health: /health`);

  // Import GTFS static data (node-gtfs)
  console.log(`📦 Importing GTFS static data...`);
  gtfsServer
    .doImport()
    .then(() => {
      console.log(`🚌 GTFS static data ready`);
    })
    .catch((err) => {
      console.error(`⚠️ GTFS import failed: ${err.message}`);
    });

  // Load GTFS static timetable data for fallback scheduled times (legacy - disabled in favour of gtfs-server)
  // gtfs.initGTFS().then(...).catch(...)
});

process.on("SIGTERM", () => {
  console.log("SIGTERM received, closing server...");
  server.close(() => {
    console.log("Server closed");
    process.exit(0);
  });
});

// Global handlers to prevent uncaught errors from crashing the process
process.on("uncaughtException", (err) => {
  console.error("💥 UNCAUGHT EXCEPTION:", err.message);
  console.error(err.stack);
});

process.on("unhandledRejection", (reason) => {
  console.error("💥 UNHANDLED REJECTION:", reason);
});

// Express error-handling middleware (must be registered last, with 4 params)
app.use((err, req, res, _next) => {
  console.error("💥 Express error:", err.message);
  console.error(err.stack);
  if (!res.headersSent) {
    res.status(500).json({ error: "Internal server error" });
  }
});
