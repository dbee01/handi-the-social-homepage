#!/usr/bin/env node
/**
 * check-radio.js — standalone checker for every radio station in the Radio module.
 *
 * Parses the STATIONS array out of modules/radio/radio.module.js and probes each
 * station's stream URL, reporting which respond and which are dead. No framework,
 * no dependencies beyond a recent Node (uses the built-in fetch + AbortController).
 *
 * Usage:
 *     node scripts/check-radio.js            # check all stations
 *     node scripts/check-radio.js --name RTÉ # only stations whose name matches
 *     node scripts/check-radio.js --timeout 10000
 *
 * Notes on how "reachable" is judged:
 *   - HEAD is tried first (cheap). Many icecast/streaming hosts reject HEAD or
 *     treat it oddly, so on a non-2xx/3xx we fall back to a GET with a byte cap
 *     via AbortController — we only care that a stream starts, not to download it.
 *   - Live streams legitimately return 200 and (typically) audio/* content types.
 *     A DNS/connect failure or an HTTP 4xx/5xx marks the station as UNREACHABLE.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const MODULE_PATH = path.join(__dirname, "..", "modules", "radio", "radio.module.js");
const DEFAULT_TIMEOUT_MS = 8000;

// --- argument parsing --------------------------------------------------------

function parseArgs(argv) {
  const args = { name: null, timeout: DEFAULT_TIMEOUT_MS, all: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--name") args.name = argv[++i];
    else if (a === "--timeout") args.timeout = parseInt(argv[++i], 10) || DEFAULT_TIMEOUT_MS;
    else if (a === "--all") args.all = true;
    else if (a === "-h" || a === "--help") args.help = true;
  }
  return args;
}

// --- station extraction ------------------------------------------------------

/**
 * Pull the STATIONS array entries (name + url) out of radio.module.js without
 * executing the browser code. The array is `const STATIONS = [ ... ];` where every
 * item is an object literal with `name:` and `url:` string properties.
 */
function extractStations(source) {
  const start = source.indexOf("const STATIONS = [");
  if (start === -1) throw new Error("Could not find `const STATIONS = [` in radio.module.js");

  const open = source.indexOf("[", start);
  const close = matchingBracket(source, open);
  if (close === -1) throw new Error("Could not find the closing `]` of STATIONS");

  const body = source.slice(open + 1, close);

  const stations = [];
  // Each entry is an object literal; split on `name:` boundaries.
  // Matches: name: "..." ... url: "..."
  const re = /name:\s*"([^"]+)"[\s\S]*?url:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    stations.push({ name: m[1], url: m[2] });
  }
  return stations;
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

// --- stream probing ----------------------------------------------------------

async function probeStream(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    // 1) Cheap HEAD first.
    try {
      const res = await fetch(url, { method: "HEAD", signal: ctrl.signal, redirect: "follow" });
      if (res.ok) {
        return { reachable: true, status: res.status, type: res.headers.get("content-type") };
      }
    } catch (_) {
      // fall through to GET — many stream hosts dislike HEAD.
    }

    // 2) GET with an early abort once the stream starts flowing.
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow" });
    if (res.ok) {
      return {
        reachable: true,
        status: res.status,
        type: res.headers.get("content-type"),
      };
    }
    return { reachable: false, status: res.status, type: res.headers.get("content-type") };
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    return {
      reachable: false,
      status: aborted ? `TIMEOUT (${timeoutMs}ms)` : `ERROR`,
      type: aborted ? err.message : (err && err.message) || String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

// --- main --------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(`Usage: node scripts/check-radio.js [--name SUBSTRING] [--timeout MS] [--all]`);
    return;
  }

  if (!fs.existsSync(MODULE_PATH)) {
    console.error(`Error: ${MODULE_PATH} not found.`);
    process.exit(1);
  }

  const source = fs.readFileSync(MODULE_PATH, "utf8");
  const stations = extractStations(source);

  const targets = stations.filter((s) =>
    !args.name || s.name.toLowerCase().includes(args.name.toLowerCase()),
  );

  if (targets.length === 0) {
    console.log(`No stations match --name "${args.name}".`);
    return;
  }

  console.log(`Checking ${targets.length} of ${stations.length} station(s)...\n`);

  let reached = 0;
  let failed = 0;
  const failures = [];

  for (const s of targets) {
    const r = await probeStream(s.url, args.timeout);
    if (r.reachable) {
      reached++;
      console.log(`  OK     ${s.name.padEnd(28)} ${r.status}  ${r.type || "(no content-type)"}`);
    } else {
      failed++;
      failures.push({ name: s.name, url: s.url, status: r.status });
      console.error(`  DEAD   ${s.name.padEnd(28)} ${r.status}`);
    }
  }

  console.log(`\nSummary: ${reached} reachable, ${failed} unreachable.`);

  if (failed > 0) {
    console.log("\nUnreachable stations:");
    for (const f of failures) {
      console.log(`  - ${f.name}\n      ${f.url}\n      [${f.status}]`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("check-radio failed:", err);
  process.exit(1);
});
