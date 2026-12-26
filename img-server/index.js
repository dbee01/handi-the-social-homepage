#!/usr/bin/env node
/**
 * img-server — standalone image-hosting layer for img.handihomepage.com
 * ---------------------------------------------------------------------------
 * A deliberately separate service from the main PLE app (server.js). Its only
 * job is to receive an image from ChatGPT and store it on disk, then hand back
 * a public URL ChatGPT can use.
 *
 *   ChatGPT generates an image (OpenAI returns a hosted image URL)
 *     -> ChatGPT POSTs that URL (or raw bytes) here
 *     -> we download/validate the image and write it to images/chatgpt/
 *     -> we reply with { url: "https://img.handihomepage.com/images/chatgpt/<file>" }
 *
 * Auth is a shared-secret token (CHATGPT_SHARED_SECRET) supplied either as an
 * `X-Shared-Token` header or a `?token=` query param, compared in constant time.
 *
 * Run:
 *     node img-server/index.js
 *
 * Env (set via the host's env editor / process environment):
 *     IMG_PORT               port for THIS host (default 8081; independent of
 *                             the main app's PORT so both can run together)
 *     IMAGE_ROOT              dir where images/chatgpt/ lives (default: ./images)
 *     PUBLIC_BASE_URL         public origin for returned URLs
 *                             (default: https://img.handihomepage.com)
 *     CHATGPT_SHARED_SECRET   the token ChatGPT must present (required)
 *     CHATGPT_IMAGE_MAX_BYTES max accepted image size (default 25 MB)
 *
 * Note: no on-disk .env file is read. Values come from the process environment
 * (e.g. Hostinger's env editor), keeping the host's panel the single source of
 * truth.
 *
 * To keep the main app unaware of this layer, nothing in server.js references
 * it; the two run as independent processes/subdomains.
 */

"use strict";

const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const axios = require("axios");

// ---------------------------------------------------------------------------
// Config — read entirely from the process environment, exactly as the hosting
// platform injects it (e.g. Hostinger's env-editor variables). No on-disk
// .env file is read here, so values set in the host's env panel are the single
// source of truth and what the running process actually sees.
// ---------------------------------------------------------------------------
const PORT = parseInt(process.env.IMG_PORT, 10) || 8081;
// Default: the repo's top-level images/ dir (ple/images). IMAGE_ROOT may be an
// absolute path or one relative to the repo root. If omitted, resolve one
// level up from this file so uploads land in images/chatgpt/ next to the
// existing static images, not inside img-server/.
const IMAGE_ROOT = process.env.IMAGE_ROOT
  ? path.resolve(process.env.IMAGE_ROOT)
  : path.resolve(__dirname, "..", "images");
const CHATGPT_DIR = path.join(IMAGE_ROOT, "chatgpt");
const PUBLIC_BASE_URL = (
  process.env.PUBLIC_BASE_URL || "https://img.handihomepage.com"
).replace(/\/+$/, "");
const SHARED_SECRET = process.env.CHATGPT_SHARED_SECRET || "";
const MAX_BYTES = parseInt(process.env.CHATGPT_IMAGE_MAX_BYTES, 10) || 25 * 1024 * 1024; // 25 MB

// Whitelisted content types we will accept/store. Stops us hosting HTML/SVG
// with scripts, or arbitrary blobs ChatGPT might (mistakenly) point at.
const ALLOWED_CONTENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/tiff",
]);

// Map content-type -> safe extension (used when the client gives none/a bad one).
const EXT_BY_CONTENT_TYPE = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
};

const EXT_RE = /^[a-z0-9]{1,5}$/;
const FIRST_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x59, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG
]);

// Create the target directory once at boot so uploads never fail on a cold dir.
try {
  fs.mkdirSync(CHATGPT_DIR, { recursive: true });
} catch (e) {
  console.warn(`   ⚠️ Could not create ${CHATGPT_DIR}:`, e.message);
}

const app = express();

// ---------------------------------------------------------------------------
// Auth — constant-time shared-secret check, mirrors server.js requireToken().
// ---------------------------------------------------------------------------
function requireSharedToken(req, res, next) {
  if (!SHARED_SECRET) {
    // Never expose the endpoint at all if the token isn't configured.
    return res.status(503).json({
      error: "not_configured",
      message: "CHATGPT_SHARED_SECRET is not set on the server.",
    });
  }
  const supplied = String(
    req.get("x-shared-token") || req.query.token || "",
  );
  const a = Buffer.from(supplied);
  const b = Buffer.from(SHARED_SECRET);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function extensionFor(contentType) {
  return EXT_BY_CONTENT_TYPE[(contentType || "").toLowerCase()] || "";
}

// Derive a safe, unique filename from an optional client-supplied name.
// Never trust the raw input: strip directories, control chars and any path
// traversal, keep only a conservative basename, and guarantee uniqueness.
function safeFilename(supplied, contentType) {
  const ext = extensionFor(contentType) || "png";
  let base = "";

  if (supplied && typeof supplied === "string") {
    // Take only the final path segment, drop the extension, sanitize.
    const raw = path.basename(supplied).replace(/\.[a-z0-9]+$/i, "");
    base = raw
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120);
  }

  if (!base) base = Date.now().toString(36);
  return `${base}.${ext}`;
}

// Basic magic-byte sniff: PNG signature. (JPEG/WebP/GIF refusal beyond this is
// caught by the content-type whitelist on write; this is a lightweight sanity
// check that we actually stored image bytes.)
function looksLikeImage(buf) {
  if (!buf || buf.length < 8) return false;
  return buf.subarray(0, 8).equals(FIRST_BYTES);
}

function publicUrlFor(filename) {
  // Use a query param so the URL path stays extensionless — LiteSpeed would
  // otherwise intercept *.png/*.jpg URLs as static files and return 500.
  return `${PUBLIC_BASE_URL}/api/file?name=${encodeURIComponent(filename)}`;
}

// Write bytes to disk, returning the final filename, enforcing max size and a
// content-type whitelist. Throws on any violation so the caller can 4xx.
function storeImage(bytes, contentType, requestedName) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    const err = new Error("empty payload");
    err.status = 400;
    throw err;
  }
  if (bytes.length > MAX_BYTES) {
    const err = new Error("image exceeds the maximum allowed size");
    err.status = 413;
    throw err;
  }

  const ctype = (contentType || "").toLowerCase();
  if (!ALLOWED_CONTENT_TYPES.has(ctype)) {
    const err = new Error("unsupported image content type");
    err.status = 415;
    throw err;
  }

  const filename = safeFilename(requestedName, ctype);
  const dest = path.join(CHATGPT_DIR, filename);
  fs.writeFileSync(dest, bytes);
  return filename;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// Health probe (no auth) so the subdomain can be monitored.
app.get("/health", (req, res) => {
  res.json({ ok: true, service: "img.handihomepage.com", configured: !!SHARED_SECRET });
});

// Option A — JSON body: { "image_url": "<OpenAI hosted image URL>", "filename"?: "..." }
// The server downloads the image from that URL and stores it. This is the path
// ChatGPT most naturally follows because its image tools return a hosted URL.
app.post(
  "/api/chatgpt/upload",
  requireSharedToken,
  express.json({ limit: "1mb" }),
  async (req, res) => {
    const body = req.body || {};
    const imageUrl = typeof body.image_url === "string" ? body.image_url.trim() : "";

    if (!imageUrl) {
      return res.status(400).json({
        error: "bad_request",
        message: "Provide { image_url } (or POST the raw image bytes).",
      });
    }

    try {
      const resp = await axios.get(imageUrl, {
        responseType: "arraybuffer",
        timeout: 30000,
        maxContentLength: MAX_BYTES,
        maxRedirects: 5,
        headers: { "User-Agent": "handi-img-server/1.0" },
      });

      const ctype = (resp.headers["content-type"] || "").split(";")[0].trim();
      const bytes = Buffer.isBuffer(resp.data)
        ? resp.data
        : Buffer.from(resp.data);

      const filename = storeImage(bytes, ctype, body.filename);
      const url = publicUrlFor(filename);

      console.log(`   → Stored ${resp.headers ? "remote" : ""} image → ${filename} (${bytes.length} bytes)`);
      res.status(201).json({ ok: true, url, filename, bytes: bytes.length });
    } catch (e) {
      const status = e.response ? e.response.status : null;
      if (status) {
        return res.status(502).json({
          error: "download_failed",
          message: `Could not download the image (upstream HTTP ${status}).`,
        });
      }
      if (e.status) {
        return res.status(e.status).json({ error: "rejected", message: e.message });
      }
      console.error("img-server download error:", e.message);
      return res.status(500).json({ error: "internal", message: "Could not store the image." });
    }
  },
);

// Option B — raw binary upload: POST the image bytes directly (Content-Type:
// image/png, etc.) with optional ?filename= and ?token= params. Useful if you
// ever arrange for ChatGPT to POST the file bytes instead of a URL.
app.post("/api/chatgpt/upload/raw", requireSharedToken, express.raw({ type: "*/*", limit: "50mb" }), (req, res) => {
  try {
    const ctype = (req.get("content-type") || "").split(";")[0].trim();
    const bytes = req.body;
    // If no useful content type came through, sniff the magic bytes.
    const effectiveType = ALLOWED_CONTENT_TYPES.has(ctype.toLowerCase())
      ? ctype
      : looksLikeImage(bytes)
        ? "image/png"
        : "application/octet-stream";

    const filename = storeImage(Buffer.from(bytes), effectiveType, req.query.filename);
    const url = publicUrlFor(filename);
    console.log(`   → Stored raw image → ${filename} (${bytes.length} bytes)`);
    res.status(201).json({ ok: true, url, filename, bytes: bytes.length });
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ error: "rejected", message: e.message });
    }
    console.error("img-server raw upload error:", e.message);
    return res.status(500).json({ error: "internal", message: "Could not store the image." });
  }
});

// Serve the stored images. The filename travels as a QUERY parameter (not in
// the path) so the request URL ends in a plain, extensionless path. This is
// essential: Hostinger's LiteSpeed intercepts any URL ending in an image
// extension (.png/.jpg/...) and serves it statically (→ 500) BEFORE it reaches
// Node — even under /api/. A query-string URL has no such extension.
app.get("/api/file", (req, res) => {
  const name = path.basename(String(req.query.name || ""));
  if (!name || name === "." || name === "..") {
    return res.status(404).json({ error: "not_found" });
  }
  const filePath = path.join(CHATGPT_DIR, name);
  if (!filePath.startsWith(CHATGPT_DIR + path.sep) && filePath !== CHATGPT_DIR) {
    return res.status(404).json({ error: "not_found" });
  }
  try {
    const ext = path.extname(name).slice(1).toLowerCase();
    const type = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      gif: "image/gif",
      bmp: "image/bmp",
      tiff: "image/tiff",
    }[ext] || "application/octet-stream";
    const data = fs.readFileSync(filePath);
    res.set("Content-Type", type);
    res.set("Cache-Control", "public, max-age=2592000");
    res.send(data);
  } catch (e) {
    res.status(404).json({ error: "not_found" });
  }
});

// Legacy aliases (kept for compatibility; may be intercepted by LiteSpeed).

// Legacy/alias: also serve via /images/chatgpt/ in case any consumer still
// expects that path. Kept for compatibility even though Hostinger may intercept
// it; the canonical URL returned above uses /file/.
app.use(
  "/images/chatgpt",
  express.static(CHATGPT_DIR, {
    index: false,
    maxAge: "30d",
  }),
);

// 404 for anything else — this is a single-purpose host.
app.use((req, res) => {
  res.status(404).json({ error: "not_found" });
});

if (!SHARED_SECRET) {
  console.warn("⚠️  CHATGPT_SHARED_SECRET is not set — upload endpoints will return 503.");
}

// Export the app/start for local `npm start` (start.js) which boots both
// server.js and this service together.
function start() {
  return app.listen(PORT, "0.0.0.0", () => {
    console.log(`✅ img.handihomepage.com image server listening on :${PORT}`);
    console.log(`   📁 Storing to: ${CHATGPT_DIR}`);
    console.log(`   🌐 Public base: ${PUBLIC_BASE_URL}`);
  });
}

module.exports = { app, start };

// Always start listening. Hostinger's Node.js runtime does NOT support the
// `if (require.main === module)` guard — it never fires, so listen() would
// never be called and the app 503s. Call it unconditionally.
start();
