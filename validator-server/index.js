#!/usr/bin/env node
/**
 * validator-server — hosted feed validator for validator.handihomepage.com
 * ---------------------------------------------------------------------------
 * A deliberately separate service from the main PLE app. It exposes a small
 * HTTP API that validates arbitrary feeds (RSS 2.0, Atom, RSS 1.0/RDF, and
 * JSON Feed), so ChatGPT (or any client) can call it with a URL and get back a
 * machine-readable verdict.
 *
 *   POST /api/validate        { "url": "https://example.com/feed.xml" }
 *     -> { ok, valid, format, items, title, status, reason, url }
 *
 *   GET  /health              -> { ok, service, configured }
 *
 * Auth: a shared-secret token (VALIDATOR_SHARED_SECRET) supplied as an
 * `X-Shared-Token` header or `?token=` query param, compared in constant time.
 * When no secret is configured, the endpoint is open (useful for a public
 * utility), but *setting* the secret is recommended to prevent abuse as an
 * open proxy / SSRF vector.
 *
 * Run:
 *     node validator-server/index.js
 *
 * Env (set via the host's env editor / process environment):
 *     VALIDATOR_PORT           port (default 8082; independent of the app PORT)
 *     VALIDATOR_SHARED_SECRET  optional token clients must present
 *     VALIDATOR_MAX_BYTES      max feed size to download (default 5 MB)
 *     VALIDATOR_TIMEOUT_MS     upstream fetch timeout (default 10000)
 *     ALLOW_ANY_HOST           set to "true" to disable SSRF host filtering
 *
 * Note: no on-disk .env file is read. Values come from the process environment
 * (e.g. Hostinger's env editor), keeping the host's panel the single source of
 * truth. This mirrors img-server/index.js.
 *
 * Security: to prevent the endpoint being abused as a blind SSRF proxy, the
 * target URL's host must resolve to a public hostname (no IP literals, no
 * loopback/link-local/private ranges) unless ALLOW_ANY_HOST=true.
 */

"use strict";

const express = require("express");
const crypto = require("crypto");
const axios = require("axios");
const dns = require("dns").promises;
const net = require("net");

// ---------------------------------------------------------------------------
// Config — read entirely from the process environment.
// ---------------------------------------------------------------------------
const PORT = parseInt(process.env.VALIDATOR_PORT, 10) || 8082;
const SHARED_SECRET = process.env.VALIDATOR_SHARED_SECRET || "";
const MAX_BYTES = parseInt(process.env.VALIDATOR_MAX_BYTES, 10) || 5 * 1024 * 1024; // 5 MB
const TIMEOUT_MS = parseInt(process.env.VALIDATOR_TIMEOUT_MS, 10) || 10000;
const ALLOW_ANY_HOST = process.env.ALLOW_ANY_HOST === "true";

const app = express();

// ---------------------------------------------------------------------------
// SSRF protection — only allow public, remote hostnames.
// ---------------------------------------------------------------------------
function isPublicIp(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    if (parts.some((n) => n < 0 || n > 255 || Number.isNaN(n))) return false;
    // 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10 (CGNAT), 127.0.0.0/8,
    // 169.254.0.0/16 (link-local), 172.16.0.0/12, 192.0.0.0/24, 192.168.0.0/16,
    // 198.18.0.0/15 (benchmark), multicast/reserved 224+/240+.
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 0) return false;
    if (a === 192 && b === 168) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a >= 224) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return false;
    if (lower.startsWith("fe80")) return false; // link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return false; // unique local
    return true;
  }
  return false;
}

async function assertSafeHost(url) {
  if (ALLOW_ANY_HOST) return;
  const host = url.hostname;
  // Reject IPv4/IPv6 literals outright.
  if (net.isIP(host)) {
    throw new Error("IP-literal hosts are not allowed");
  }
  // Reject a hostname that has no dots (e.g. "localhost") unless it is a
  // well-formed public domain. Simple heuristic: require at least one dot OR
  // be a known public suffix; for our usage, require a dot.
  if (!host.includes(".")) {
    throw new Error("host must be a public domain name");
  }
  // Resolve and verify every address is public.
  let addrs;
  try {
    addrs = await dns.resolve4(host);
  } catch (_) {
    /* fall through to IPv6 */
  }
  if (!addrs) addrs = [];
  try {
    addrs = addrs.concat(await dns.resolve6(host));
  } catch (_) {
    /* ignore */
  }
  if (!addrs.length) {
    throw new Error("could not resolve host");
  }
  if (!addrs.every(isPublicIp)) {
    throw new Error("host resolves to a non-public address");
  }
}

// ---------------------------------------------------------------------------
// Auth — constant-time shared-secret check (only enforced when configured).
// ---------------------------------------------------------------------------
function requireToken(req, res, next) {
  if (!SHARED_SECRET) return next(); // open when unconfigured
  const supplied = String(req.get("x-shared-token") || req.query.token || "");
  const a = Buffer.from(supplied);
  const b = Buffer.from(SHARED_SECRET);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}

// ---------------------------------------------------------------------------
// Feed detection + parsing
// ---------------------------------------------------------------------------
function detectFormat(body, contentType) {
  const ct = (contentType || "").toLowerCase();

  // JSON Feed — content type json OR body starting with `{` and having items.
  if (ct.includes("json") || (body || "").trim().startsWith("{")) {
    try {
      const obj = JSON.parse(body);
      if (obj && (Array.isArray(obj.items) || obj.version || obj.title)) {
        return "jsonfeed";
      }
    } catch (_) {
      /* not JSON */
    }
  }

  if (/<feed\b/i.test(body) && /<entry\b/i.test(body)) return "atom";
  if (/<rss\b/i.test(body)) return "rss";
  if (/<rdf:RDF\b/i.test(body) || /<RDF\b/i.test(body)) return "rdf";
  return null;
}

function decodeEntities(s) {
  return (s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function summarize(body, format) {
  switch (format) {
    case "rss":
    case "rdf": {
      const items = (body.match(/<item(?:\s[^>]*)?>/gi) || []).length;
      const t = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i.exec(body);
      return { items, title: t ? decodeEntities(t[1].trim()) : null };
    }
    case "atom": {
      const items = (body.match(/<entry(?:\s[^>]*)?>/gi) || []).length;
      const t = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i.exec(body);
      return { items, title: t ? decodeEntities(t[1].trim()) : null };
    }
    case "jsonfeed": {
      const obj = JSON.parse(body);
      return { items: Array.isArray(obj.items) ? obj.items.length : 0, title: obj.title || null };
    }
    default:
      return { items: 0, title: null };
  }
}

async function validateFeed(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch (_) {
    return { valid: false, reason: "malformed URL", url: rawUrl };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { valid: false, reason: "only http(s) URLs are supported", url: rawUrl };
  }

  try {
    await assertSafeHost(url);
  } catch (e) {
    return { valid: false, reason: e.message, url: rawUrl };
  }

  try {
    const resp = await axios.get(rawUrl, {
      responseType: "text",
      timeout: TIMEOUT_MS,
      maxContentLength: MAX_BYTES,
      maxRedirects: 5,
      validateStatus: () => true, // we handle status ourselves
      headers: {
        "User-Agent": "handi-validator/1.0",
        Accept:
          "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, application/json, */*",
      },
    });

    const status = resp.status;
    if (status >= 400) {
      return { valid: false, status, reason: `HTTP ${status}`, format: null, url: rawUrl };
    }

    const contentType = resp.headers["content-type"] || "";
    const body = typeof resp.data === "string" ? resp.data : JSON.stringify(resp.data);
    const format = detectFormat(body, contentType);

    if (!format) {
      return {
        valid: false,
        status,
        reason: "unrecognised format (not RSS/Atom/RDF/JSON Feed)",
        format: null,
        url: rawUrl,
      };
    }

    const { items, title } = summarize(body, format);
    if (items === 0) {
      return {
        valid: false,
        status,
        reason: `parsed as ${format} but has no entries`,
        format,
        title,
        items,
        url: rawUrl,
      };
    }

    return { valid: true, status, format, items, title, url: rawUrl };
  } catch (e) {
    return {
      valid: false,
      reason: e && (e.message || String(e)),
      url: rawUrl,
    };
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "validator.handihomepage.com",
    configured: !!SHARED_SECRET,
  });
});

// Single endpoint ChatGPT calls. Accepts a single URL or a list of URLs and
// validates each, returning a per-URL verdict plus an aggregate summary.
app.post("/api/validate", requireToken, express.json({ limit: "1mb" }), async (req, res) => {
  const body = req.body || {};

  // Normalize input: a single `url` string, or a `urls` array.
  let inputs = [];
  if (typeof body.url === "string" && body.url) inputs.push(body.url);
  if (Array.isArray(body.urls)) {
    for (const u of body.urls) if (typeof u === "string" && u) inputs.push(u);
  }
  inputs = inputs.filter((v, i) => inputs.indexOf(v) === i); // de-dupe

  if (inputs.length === 0) {
    return res.status(400).json({
      ok: false,
      error: "bad_request",
      message: "Provide { url } or { urls: [...] } to validate.",
    });
  }

  const results = [];
  for (const u of inputs) {
    results.push(await validateFeed(u));
  }

  const validCount = results.filter((r) => r.valid).length;
  res.json({
    ok: true,
    count: results.length,
    valid: validCount,
    results,
  });
});

// 404 for anything else
app.use((req, res) => {
  res.status(404).json({ error: "not_found" });
});

function start() {
  return app.listen(PORT, "0.0.0.0", () => {
    console.log(`✅ validator.handihomepage.com listening on :${PORT}`);
    console.log(`   🔒 Auth: ${SHARED_SECRET ? "token required" : "OPEN (no secret set)"}`);
    console.log(`   🌐 SSRF filter: ${ALLOW_ANY_HOST ? "disabled" : "enabled"}`);
  });
}

module.exports = { app, start };

// Always start listening (Hostinger's runtime does not support the
// `require.main === module` guard).
start();
