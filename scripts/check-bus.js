#!/usr/bin/env node
/**
 * check-bus.js — standalone checker for the Bus tracker (GTFS) backend.
 *
 * The bus module reads its data from the app's own /api/bus/* endpoints, which
 * are served locally (not from an external host), so "reachability" here means:
 *   - the static GTFS SQLite database imported without error and is populated
 *     (doImport() in js/core/gtfs-server.js swaps data/gtfs.sqlite into place
 *     only after every agency zip finishes downloading+importing), and
 *   - the runtime endpoints return non-empty payloads.
 *
 * Usage:
 *     node scripts/check-bus.js                  # probe localhost:3000
 *     node scripts/check-bus.js --base https://staging.handihomepage.com
 *     node scripts/check-bus.js --json           # print machine-readable result
 *
 * Without --base it targets http://localhost:3000. Points it checks:
 *   1. /api/bus/v2/routes                         (static GTFS; non-empty routes)
 *   2. /api/bus/v2/stops?route_id=<first route>   (static GTFS; non-empty stops)
 *   3. /api/bus-realtime?route=...&stops=...      (realtime GTFS-RT / scheduled)
 * The realtime check is informational: it reports success but does not fail the
 * suite when it returns an empty `buses` list, because a stop is legitimately
 * allowed to have no imminent departures. The static checks do fail the script.
 *
 * No framework, no deps beyond a recent Node (built-in fetch + AbortController).
 */

"use strict";

const DEFAULT_BASE = "http://localhost:3000";
const DEFAULT_TIMEOUT_MS = 8000;

// --- argument parsing --------------------------------------------------------

function parseArgs(argv) {
  const args = { base: DEFAULT_BASE, timeout: DEFAULT_TIMEOUT_MS, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") args.base = argv[++i];
    else if (a === "--timeout") args.timeout = parseInt(argv[++i], 10) || DEFAULT_TIMEOUT_MS;
    else if (a === "--json") args.json = true;
    else if (a === "-h" || a === "--help") args.help = true;
  }
  return args;
}

// --- HTTP probing ----------------------------------------------------------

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
      "Usage: node scripts/check-bus.js [--base URL] [--timeout MS] [--json]",
    );
    console.log("       (default base: http://localhost:3000)");
    return;
  }

  const results = [];
  let failed = 0;

  console.log(`Checking bus backend at ${base} ...\n`);

  // 1) Static routes
  const routes = await probe(`${base}/api/bus/v2/routes`, args.timeout);
  const routeCount = routes.body && Array.isArray(routes.body.routes)
    ? routes.body.routes.length
    : 0;
  if (routes.ok && routeCount > 0) {
    results.push({ check: "routes", ok: true, detail: `${routeCount} routes` });
    console.log(`  OK     routes  ${routes.status}  ${routeCount} route(s)`);
  } else {
    failed++;
    results.push({
      check: "routes",
      ok: false,
      detail: routes.ok
        ? "empty routes (GTFS import may not have completed)"
        : routes.err || `HTTP ${routes.status}`,
    });
    console.error(
      `  DEAD   routes  ${routes.status}  ${
        routes.ok ? "0 routes (empty GTFS database)" : (routes.err || "")
      }`,
    );
  }

  // 2) Static stops — needs a route_id; borrow the first route.
  let firstRouteId = null;
  if (routes.body && Array.isArray(routes.body.routes) && routes.body.routes[0]) {
    firstRouteId = routes.body.routes[0].route_id;
  }
  if (firstRouteId) {
    const stops = await probe(
      `${base}/api/bus/v2/stops?route_id=${encodeURIComponent(firstRouteId)}`,
      args.timeout,
    );
    const stopCount = stops.body && Array.isArray(stops.body.stops)
      ? stops.body.stops.length
      : 0;
    if (stops.ok && stopCount > 0) {
      results.push({ check: "stops", ok: true, detail: `${stopCount} stops` });
      console.log(`  OK     stops   ${stops.status}  ${stopCount} stop(s)`);
    } else {
      failed++;
      results.push({
        check: "stops",
        ok: false,
        detail: stops.ok ? "empty stops" : stops.err || `HTTP ${stops.status}`,
      });
      console.error(`  DEAD   stops   ${stops.status}`);
    }
  } else {
    // No route ids at all — skip the stops probe, already counted via routes.
    results.push({ check: "stops", ok: false, detail: "no route_id available" });
    console.error("  SKIP   stops   (no route_id available)");
  }

  // 3) Realtime — informational. An empty `buses` list is a valid answer.
  let rtResult = { ok: false, detail: "skipped (no route/stops available)" };
  if (firstRouteId) {
    // We don't have a matching stop id without hitting stops first, so reuse a
    // best-effort stop from the stops probe above when available.
    let stopId = null;
    const stops2 = results.find((r) => r.check === "stops");
    if (stops2 && stops2.ok) {
      const again = await probe(
        `${base}/api/bus/v2/stops?route_id=${encodeURIComponent(firstRouteId)}`,
        args.timeout,
      );
      if (again.body && Array.isArray(again.body.stops) && again.body.stops[0]) {
        stopId = again.body.stops[0].stop_id;
      }
    }
    if (stopId) {
      // Use the short name if available for the realtime endpoint, else raw id.
      let routeShort = firstRouteId;
      if (routes.body.routes[0].short_name) {
        routeShort = routes.body.routes[0].short_name;
      }
      const rt = await probe(
        `${base}/api/bus-realtime?route=${encodeURIComponent(routeShort)}&stops=${encodeURIComponent(stopId)}`,
        args.timeout,
      );
      const hasPayload = rt.ok && rt.body && rt.body.stops && rt.body.stops.length > 0;
      if (hasPayload) {
        // Reachable; empty `buses` is fine, so always OK if payload is well-formed.
        rtResult = { ok: true, detail: "realtime endpoint responded" };
        results.push({ check: "realtime", ok: true, detail: "responded" });
        console.log(`  OK     realtime ${rt.status}  responded`);
      } else {
        rtResult = { ok: false, detail: rt.err || `HTTP ${rt.status}` };
        results.push({ check: "realtime", ok: false, detail: rtResult.detail });
        console.error(`  DEAD   realtime ${rt.status}`);
      }
    } else {
      results.push({ check: "realtime", ok: false, detail: "no stop_id available" });
      console.error("  SKIP   realtime (no stop_id available)");
    }
  }

  console.log(
    `\nSummary: ${results.filter((r) => r.ok).length} passed, ${
      results.filter((r) => !r.ok).length
    } failed.`,
  );

  if (args.json) {
    console.log(JSON.stringify({ base, results }, null, 2));
  }

  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("check-bus failed:", err);
  process.exit(1);
});
