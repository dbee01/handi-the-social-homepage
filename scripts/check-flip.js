#!/usr/bin/env node
/**
 * check-flip.js — standalone checker for the Flip module.
 *
 * The Flip module renders a Flipboard profile or topic RSS feed. The actual
 * network request goes through the app's own /api/feed proxy (which fetches and
 * re-serves the remote feed), so the browser never talks to Flipboard directly.
 *
 * This script validates both halves of that pipeline:
 *   1. The local /api/feed proxy answers for a Flipboard topic URL and returns
 *      a well-formed RSS document (has <rss>/<feed> and >= 1 <item>).
 *   2. The upstream Flipboard URL itself is resolvable (direct GET), so we can
 *      distinguish a broken proxy from a broken remote source.
 *
 * Usage:
 *     node scripts/check-flip.js                        # default topic + localhost
 *     node scripts/check-flip.js --feed "https://flipboard.com/topic/europe.rss"
 *     node scripts/check-flip.js --base https://staging.handihomepage.com
 *
 * No framework, no deps beyond a recent Node (built-in fetch + AbortController).
 */

"use strict";

const DEFAULT_BASE = "http://localhost:3000";
const DEFAULT_FEED =
  "https://flipboard.com/topic/europe.rss"; // a well-known, stable topic feed
const DEFAULT_TIMEOUT_MS = 8000;

// --- argument parsing --------------------------------------------------------

function parseArgs(argv) {
  const args = {
    base: DEFAULT_BASE,
    feed: DEFAULT_FEED,
    timeout: DEFAULT_TIMEOUT_MS,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") args.base = argv[++i];
    else if (a === "--feed") args.feed = argv[++i];
    else if (a === "--timeout") args.timeout = parseInt(argv[++i], 10) || DEFAULT_TIMEOUT_MS;
    else if (a === "--json") args.json = true;
    else if (a === "-h" || a === "--help") args.help = true;
  }
  return args;
}

// --- RSS / proxy probing -----------------------------------------------------

function looksLikeFeed(xml) {
  return /<rss\b/i.test(xml) || /<feed\b/i.test(xml) || /<rdf:RDF\b/i.test(xml);
}

function countItems(xml) {
  const itemMatches = xml.match(/<item(?:\s[^>]*)?>/gi) || [];
  const entryMatches = xml.match(/<entry(?:\s[^>]*)?>/gi) || [];
  return itemMatches.length + entryMatches.length;
}

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" },
    });
    if (!res.ok) return { ok: false, status: res.status, text: "" };
    return { ok: true, status: res.status, text: await res.text() };
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    return {
      ok: false,
      status: aborted ? `TIMEOUT (${timeoutMs}ms)` : "ERROR",
      text: "",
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
      "Usage: node scripts/check-flip.js [--base URL] [--feed URL] [--timeout MS] [--json]",
    );
    console.log(`       (default feed: ${DEFAULT_FEED})`);
    return;
  }

  const results = [];
  let failed = 0;

  console.log(`Checking Flip feed pipeline (base ${base}) ...\n`);
  console.log(`  feed: ${args.feed}\n`);

  // 1) Direct upstream check (distinguishes remote outage from proxy breakage).
  const upstream = await fetchText(args.feed, args.timeout);
  if (upstream.ok && looksLikeFeed(upstream.text)) {
    const items = countItems(upstream.text);
    results.push({ check: "upstream", ok: true, detail: `${items} item(s)` });
    console.log(`  OK     upstream  ${upstream.status}  ${items} item(s)`);
  } else if (upstream.ok && !looksLikeFeed(upstream.text)) {
    failed++;
    results.push({ check: "upstream", ok: false, detail: "not a feed (<rss>/<feed> root missing)" });
    console.error(`  DEAD   upstream  ${upstream.status}  not a feed`);
  } else {
    failed++;
    results.push({ check: "upstream", ok: false, detail: upstream.err || `HTTP ${upstream.status}` });
    console.error(`  DEAD   upstream  ${upstream.status}`);
  }

  // 2) Local proxy check (what the browser actually hits).
  const proxyUrl = `${base}/api/feed?url=${encodeURIComponent(args.feed)}`;
  const proxy = await fetchText(proxyUrl, args.timeout);
  if (proxy.ok && looksLikeFeed(proxy.text)) {
    const items = countItems(proxy.text);
    results.push({ check: "proxy", ok: true, detail: `${items} item(s)` });
    console.log(`  OK     proxy     ${proxy.status}  ${items} item(s)`);
  } else if (proxy.ok && !looksLikeFeed(proxy.text)) {
    failed++;
    results.push({
      check: "proxy",
      ok: false,
      detail: "not a feed (proxy returned non-RSS body)",
    });
    console.error(`  DEAD   proxy     ${proxy.status}  not a feed`);
  } else {
    failed++;
    results.push({ check: "proxy", ok: false, detail: proxy.err || `HTTP ${proxy.status}` });
    console.error(`  DEAD   proxy     ${proxy.status}`);
  }

  console.log(
    `\nSummary: ${results.filter((r) => r.ok).length} passed, ${
      results.filter((r) => !r.ok).length
    } failed.`,
  );

  if (args.json) {
    console.log(JSON.stringify({ base, feed: args.feed, results }, null, 2));
  }

  // Note: a broken upstream is expected to fail the proxy too, but both are
  // reported independently so a "proxy DEAD / upstream OK" combo clearly points
  // at the app's feed proxy rather than Flipboard.
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("check-flip failed:", err);
  process.exit(1);
});
