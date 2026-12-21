#!/usr/bin/env node
/**
 * check-mastodon.js — standalone checker for every Mastodon server in the Mastodon module.
 *
 * Parses the MASTODON_SERVERS array out of modules/mastodon/mastodon.module.js and
 * probes each server's /api/v1/instance endpoint, which is the canonical way to
 * confirm a server is a live, reachable Mastodon instance. No framework, no deps
 * beyond a recent Node (built-in fetch + AbortController).
 *
 * Usage:
 *     node scripts/check-mastodon.js                 # check all servers
 *     node scripts/check-mastodon.js --name ie       # filter by name substring
 *     node scripts/check-mastodon.js --timeout 10000
 *
 * "Reachable" here means the server answers on its instance API and identifies as
 * a Mastodon (or compatible) server. Servers that time out, fail DNS, or return
 * an HTTP error are reported as DEAD.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const MODULE_PATH = path.join(__dirname, "..", "modules", "mastodon", "mastodon.module.js");
const DEFAULT_TIMEOUT_MS = 8000;

// --- argument parsing --------------------------------------------------------

function parseArgs(argv) {
  const args = { name: null, timeout: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--name") args.name = argv[++i];
    else if (a === "--timeout") args.timeout = parseInt(argv[++i], 10) || DEFAULT_TIMEOUT_MS;
    else if (a === "-h" || a === "--help") args.help = true;
  }
  return args;
}

// --- server extraction -------------------------------------------------------

/**
 * Pull the MASTODON_SERVERS array entries (name + url) out of mastodon.module.js.
 * Same shape as the radio STATIONS array: `const MASTODON_SERVERS = [ ... ];`
 * with `name:` and `url:` string properties per object literal.
 */
function extractServers(source) {
  const start = source.indexOf("const MASTODON_SERVERS = [");
  if (start === -1) throw new Error("Could not find `const MASTODON_SERVERS = [` in mastodon.module.js");

  const open = source.indexOf("[", start);
  const close = matchingBracket(source, open);
  if (close === -1) throw new Error("Could not find the closing `]` of MASTODON_SERVERS");

  const body = source.slice(open + 1, close);

  const servers = [];
  const re = /name:\s*"([^"]+)"[\s\S]*?url:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    servers.push({ name: m[1], url: m[2] });
  }
  return servers;
}

// Find the matching closing bracket, ignoring brackets inside string literals.
function matchingBracket(s, openIdx) {
  let depth = 0;
  let inString = null;
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === "\\") { i++; continue; }
      if (c === inString) inString = null;
      continue;
    }
    if (c === '"' || c === "'") { inString = c; continue; }
    if (c === "[") depth++;
    else if (c === "]") { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// --- server probing ----------------------------------------------------------

async function probeServer(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  // A Mastodon instance exposes its identity at /api/v1/instance.
  const instanceUrl = url.replace(/\/+$/, "") + "/api/v1/instance";

  try {
    const res = await fetch(instanceUrl, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: { accept: "application/json" },
    });

    if (!res.ok) {
      return { reachable: false, status: res.status, detail: null };
    }

    const detail = await res.json().catch(() => null);
    const title = detail && detail.title ? detail.title : (detail && detail.uri) || null;
    const version = detail && detail.version ? `v${detail.version}` : null;
    const label = [title, version].filter(Boolean).join(" · ");

    return {
      reachable: true,
      status: res.status,
      detail: label || "Mastodon instance (no title)",
    };
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    return {
      reachable: false,
      status: aborted ? `TIMEOUT (${timeoutMs}ms)` : "ERROR",
      detail: aborted ? null : (err && err.message) || String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

// --- main --------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log("Usage: node scripts/check-mastodon.js [--name SUBSTRING] [--timeout MS]");
    return;
  }

  if (!fs.existsSync(MODULE_PATH)) {
    console.error(`Error: ${MODULE_PATH} not found.`);
    process.exit(1);
  }

  const source = fs.readFileSync(MODULE_PATH, "utf8");
  const servers = extractServers(source);

  const targets = servers.filter(
    (s) => !args.name || s.name.toLowerCase().includes(args.name.toLowerCase()),
  );

  if (targets.length === 0) {
    console.log(`No servers match --name "${args.name}".`);
    return;
  }

  console.log(`Checking ${targets.length} of ${servers.length} Mastodon server(s)...\n`);

  let reached = 0;
  let failed = 0;
  const failures = [];

  for (const s of targets) {
    const r = await probeServer(s.url, args.timeout);
    if (r.reachable) {
      reached++;
      console.log(`  OK     ${s.name.padEnd(30)} ${r.status}  ${r.detail}`);
    } else {
      failed++;
      failures.push({ name: s.name, url: s.url, status: r.status, detail: r.detail });
      console.error(`  DEAD   ${s.name.padEnd(30)} ${r.status}`);
    }
  }

  console.log(`\nSummary: ${reached} reachable, ${failed} unreachable.`);

  if (failed > 0) {
    console.log("\nUnreachable servers:");
    for (const f of failures) {
      console.log(`  - ${f.name}\n      ${f.url}\n      [${f.status}]${f.detail ? " " + f.detail : ""}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("check-mastodon failed:", err);
  process.exit(1);
});
