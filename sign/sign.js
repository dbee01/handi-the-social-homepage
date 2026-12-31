/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// sign/sign.js — shared signing + verification for handi-pack links.
//
// A handi-pack URL is authenticated with a SHA-256 signature that is keyed by a
// secret salt (SHA_ID_SALT) that only ever lives on the server (Hostinger's
// .env). The signature is computed over the *canonicalised* query string —
// every parameter except `id`, sorted by key — so the exact same order isn't
// required on both sides:
//
//   id = SHA256( canonicalQueryString + ":" + SHA_ID_SALT )
//
// Because the salt is server-only, the browser never needs (and never gets) the
// ability to mint a valid signature. The public/admin builders ask this module
// (via the sign.handihomepage.com subdomain) to sign a URL for them, and the
// main PLE app re-verifies the `id` on every incoming ?handi-pack= request
// before it will render the page.
//
// This module is intentionally small and dependency-free so it can be loaded
// from both the standalone sign app (sign/index.js) and the main server
// (server.js), keeping the two in lock-step.

"use strict";

const crypto = require("crypto");

// Enforce a strong secret. If unset (e.g. a brand-new checkout just pulled the
// repo) we refuse to sign/verify rather than silently minting trivially
// forgeable ids. A missing salt fails CLOSED.
function getSalt() {
  const salt = process.env.SHA_ID_SALT;
  if (!salt || String(salt).length < 12) {
    throw new Error("SHA_ID_SALT is not set (add it to your .env / host env)");
  }
  return String(salt);
}

// Canonicalise a query string for signing. We accept either a full URL or a
// bare query string. The canonical form is every param except `id`, sorted by
// key, then joined the way URLSearchParams serialises them (space as `+`).
// Detaching `id` is what lets the signer append it afterwards and the verifier
// reconstruct the same string from the incoming (already id-carrying) URL.
function canonicalize(input) {
  // Normalise the input down to its search string.
  let qs = String(input || "");
  if (/^https?:\/\//i.test(qs)) {
    const q = qs.indexOf("?");
    if (q !== -1) qs = qs.slice(q + 1);
    else qs = "";
  } else if (qs[0] === "?") {
    qs = qs.slice(1);
  } else if (qs[0] === "/") {
    // Accept "path/query" form: drop leading slash.
    qs = qs.slice(1);
  }

  const params = new URLSearchParams(qs);
  params.delete("id");
  const keys = Array.from(params.keys()).sort();
  const out = new URLSearchParams();
  for (const k of keys) {
    // A key may legitimately repeat; preserve all values in sorted-key order.
    const all = params.getAll(k);
    for (const v of all) out.append(k, v);
  }
  return out.toString();
}

// Compute the signature for a URL / query string.
function signatureFor(input) {
  const canonical = canonicalize(input);
  const salt = getSalt();
  return crypto
    .createHash("sha256")
    .update(canonical + ":" + salt, "utf8")
    .digest("hex");
}

// Sign a URL or bare query string: append `&id=<sig>` (id is set/added, never
// duplicated). The signature is computed ONLY over the canonical query string
// (domain/path are ignored), so the input may be a full URL or just "?a=1&b=2".
function signUrl(input) {
  let url = String(input || "").trim();
  const sig = signatureFor(url);

  // Rebuild so `id` lands exactly once, at the end, without disturbing other
  // params' order (which is irrelevant to verification anyway). Preserve the
  // input form: a full URL stays a full URL, a bare /?query stays a bare
  // query string (no domain is ever added by the signer).
  const hasScheme = /^https?:\/\//i.test(url);
  let id = sig;
  if (hasScheme) {
    const urlObj = new URL(url);
    urlObj.searchParams.delete("id");
    urlObj.searchParams.set("id", id);
    return urlObj.toString();
  }

  // Bare query string (or "/path?query" / "/?query"): strip any existing id,
  // then append the fresh one. Never introduce a domain.
  const qIdx = url.indexOf("?");
  if (qIdx === -1) {
    return url + (url ? "&" : "") + "id=" + encodeURIComponent(id);
  }
  const prefix = url.slice(0, qIdx + 1); // up to and including "?"
  const qs = new URLSearchParams(url.slice(qIdx + 1));
  qs.delete("id");
  qs.set("id", id);
  return prefix + qs.toString();
}

// Verify a URL's `id` against its content. Returns true only when the supplied
// id matches the recomputed signature. Constant-time compare avoids trivial
// timing leaks.
function verifyUrl(input) {
  let url = String(input || "").trim();
  let id = "";
  try {
    const urlObj = new URL(url);
    id = urlObj.searchParams.get("id") || "";
  } catch (e) {
    // Fall back to parsing a raw query string.
    const qs = url.startsWith("?") ? url.slice(1) : url;
    id = new URLSearchParams(qs).get("id") || "";
  }
  if (!id) return false;
  const expected = signatureFor(url);
  const a = Buffer.from(id, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  canonicalize,
  signatureFor,
  signUrl,
  verifyUrl,
  getSalt,
};
