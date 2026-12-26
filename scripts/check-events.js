#!/usr/bin/env node
/**
 * check-events.js — standalone checker for the Events module backend.
 *
 * The Events module calls the app's own /api/events endpoint (server-side
 * Eventbrite browse discovery). That endpoint draws on an Eventbrite token set
 * in the server's .env (EVENTBRITE_PRIVATE_TOKEN and friends), so this script
 * checks that:
 *   1. The /api/events endpoint answers (200 + `events` array), and
 *   2. It distinguishes "not configured" (no token -> 503 `not_configured`)
 *      from a genuinely empty result, so the right remedy is obvious.
 *
 * Usage:
 *     node scripts/check-events.js                    # localhost, location "cork"
 *     node scripts/check-events.js --location dublin
 *     node scripts/check-events.js --base https://staging.handihomepage.com
 *     node scripts/check-events.js --type music
 *
 * No framework, no deps beyond a recent Node (built-in fetch + AbortController).
 */

"use strict";

const DEFAULT_BASE = "http://localhost:3000";
const DEFAULT_LOCATION = "cork";
const DEFAULT_TIMEOUT_MS = 8000;

// --- argument parsing --------------------------------------------------------

function parseArgs(argv) {
  const args = {
    base: DEFAULT_BASE,
    location: DEFAULT_LOCATION,
    type: "",
    distance: "",
    timeout: DEFAULT_TIMEOUT_MS,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") args.base = argv[++i];
    else if (a === "--location") args.location = argv[++i];
    else if (a === "--type") args.type = argv[++i];
    else if (a === "--distance") args.distance = argv[++i];
    else if (a === "--timeout") args.timeout = parseInt(argv[++i], 10) || DEFAULT_TIMEOUT_MS;
    else if (a === "--json") args.json = true;
    else if (a === "-h" || a === "--help") args.help = true;
  }
  return args;
}

// --- HTTP probing ------------------------------------------------------------

async function probe(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow" });
    let body = null;
    try {
      body = await res.json();
    } catch (_) {
      /* not JSON */
    }
    return { ok: res.ok, status: res.status, body };
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    return {
      ok: false,
      status: aborted ? `TIMEOUT (${timeoutMs}ms)` : "ERROR",
      body: null,
      err: aborted ? null : (err && err.message) || String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

// --- main --------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const base = args.base.replace(/\/+$/, "");

  if (args.help) {
    console.log(
      "Usage: node scripts/check-events.js [--base URL] [--location L] [--type T] [--distance KM] [--timeout MS] [--json]",
    );
    return;
  }

  const params = new URLSearchParams();
  params.set("location", args.location);
  if (args.type) params.set("type", args.type);
  if (args.distance) params.set("distance", args.distance);
  params.set("limit", "30");

  const url = `${base}/api/events?${params.toString()}`;
  const r = await probe(url, args.timeout);

  console.log(`Checking events backend (base ${base}) ...\n`);
  console.log(`  location: ${args.location}${args.type ? `, type: ${args.type}` : ""}\n`);

  let exit = 0;

  if (r.ok) {
    const events = r.body && Array.isArray(r.body.events) ? r.body.events : null;
    if (events && events.length > 0) {
      console.log(`  OK     events   ${r.status}  ${events.length} event(s)`);
    } else if (events && events.length === 0) {
      // Reachable and configured, but no events for this area — not an error.
      console.log(`  OK     events   ${r.status}  0 events (none near "${args.location}")`);
    } else {
      console.log(`  WARN   events   ${r.status}  no "events" array in payload`);
      exit = 1;
    }
  } else if (r.status === 503 && r.body && r.body.error === "not_configured") {
    console.error(
      `  DEAD   events   ${r.status}  not configured (Eventbrite token missing in .env)`,
    );
    console.error("         Set EVENTBRITE_PRIVATE_TOKEN in the server .env and restart.");
    exit = 1;
  } else {
    console.error(`  DEAD   events   ${r.status}  ${r.err || ""}`);
    exit = 1;
  }

  if (args.json) {
    console.log(
      JSON.stringify(
        { base, location: args.location, status: r.status, body: r.body },
        null,
        2,
      ),
    );
  }

  process.exitCode = exit;
}

main().catch((err) => {
  console.error("check-events failed:", err);
  process.exit(1);
});
