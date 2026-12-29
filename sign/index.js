#!/usr/bin/env node
/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// sign/index.js — standalone signing service for sign.handihomepage.com
// ---------------------------------------------------------------------------
// A deliberately separate, tiny service whose only job is to receive a handi-pack
// URL (built by the builder forms) and hand back the same URL with a signed
// `&id=<sig>` appended. The signature is SHA-256 over the canonical query string
// keyed by SHA_ID_SALT, which lives only in the host environment — so the
// browser never learns the salt and cannot forge an id on its own.
//
//   builder ──XHR──> sign.handihomepage.com/sign  -> { url: "...&id=<sig>" }
//
// Run:
//     node sign/index.js
//
// Env (set via the host's env editor / process environment):
//     SIGN_PORT         port for THIS host (default 8082; independent of the
//                        main app's PORT and the img-server's IMG_PORT)
//     SHA_ID_SALT       the secret salt the signature is keyed by (required)
//
// Note: no on-disk .env file is read here — unlike the main server.js + the
// mail-cron script, this service reads ONLY the process environment (as
// Hostinger injects it), keeping the host's panel the single source of truth.
// ---------------------------------------------------------------------------

"use strict";

const express = require("express");
const sign = require("./sign.js");

const PORT = parseInt(process.env.SIGN_PORT, 10) || 8082;

const app = express();
app.use(express.json());

// CORS: the builders (builder.html / builder-admin.html on handihomepage.com,
// or a localhost dev copy) need to call this cross-origin.
app.use(function (req, res, next) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// Normalise the inbound value to a full URL. Accept a full URL directly, a bare
// query string, or a "/path?query" fragment.
function readUrlValue(req) {
  if (req.query && req.query.url !== undefined) return String(req.query.url).trim();
  if (req.body && typeof req.body === "object" && req.body.url !== undefined) {
    return String(req.body.url).trim();
  }
  return "";
}

app.get("/sign", (req, res) => signHandler(req, res));
app.post("/sign", (req, res) => signHandler(req, res));
// Friendly alias so the endpoint reads naturally in browser addr bars too.
app.get("/", (req, res) => {
  res.type("text/plain").send("handi sign service — POST/GET /sign?url=...");
});

function signHandler(req, res) {
  const url = readUrlValue(req);
  if (!url) {
    return res.status(400).json({ error: "missing url parameter" });
  }
  try {
    const signed = sign.signUrl(url);
    return res.json({ url: signed });
  } catch (err) {
    console.error("[sign] signing failed:", err.message);
    return res.status(500).json({ error: "signing unavailable", detail: err.message });
  }
}

// Health check so uptime probes have something cheap to hit.
app.get("/health", (req, res) => {
  res.json({ status: "ok", signingConfigured: hasSalt() });
});

function hasSalt() {
  try {
    return !!process.env.SHA_ID_SALT && process.env.SHA_ID_SALT.length >= 12;
  } catch (e) {
    return false;
  }
}

// Self-start unconditionally (mirrors img-server, required by Hostinger's Node
// runtime which doesn't honour the require.main === module guard).
app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Handi sign service running on port ${PORT}`);
  console.log(`🔑 SHA_ID_SALT ${hasSalt() ? "configured" : "MISSING"}`);
});

module.exports = app;
