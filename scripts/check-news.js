#!/usr/bin/env node
/**
 * check-news.js — standalone checker for every news source in the News module.
 *
 * Parses the NEWS_FEEDS array out of modules/news/news.module.js and fetches each
 * feed to confirm it is reachable and returns well-formed RSS/Atom with at least
 * one item. No framework, no deps beyond a recent Node (built-in fetch +
 * AbortController).
 *
 * Usage:
 *     node scripts/check-news.js              # check all feeds
 *     node scripts/check-news.js --name BBC   # filter by name substring
 *     node scripts/check-news.js --timeout 10000
 *
 * "Reachable" means the URL returns an HTTP 2xx/3xx and the body parses as RSS
 * (has <rss> or <feed>) containing at least one <item> / <entry>. A feed that
 * times out, 4xx/5xx-errors, or returns something that isn't a feed with items
 * is reported as DEAD.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const MODULE_PATH = path.join(__dirname, "..", "modules", "news", "news.module.js");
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

// --- feed extraction ---------------------------------------------------------

/**
 * Pull the NEWS_FEEDS array entries (name + url) out of news.module.js.
 * Same shape as the radio STATIONS array: `const NEWS_FEEDS = [ ... ];` with
 * `name:` and `url:` string properties per object literal.
 */
function extractFeeds(source) {
  const start = source.indexOf("const NEWS_FEEDS = [");
  if (start === -1) throw new Error("Could not find `const NEWS_FEEDS = [` in news.module.js");

  const open = source.indexOf("[", start);
  const close = matchingBracket(source, open);
  if (close === -1) throw new Error("Could not find the closing `]` of NEWS_FEEDS");

  const body = source.slice(open + 1, close);

  const feeds = [];
  const re = /name:\s*"([^"]+)"[\s\S]*?url:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    feeds.push({ name: m[1], url: m[2] });
  }
  return feeds;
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

// --- feed probing ------------------------------------------------------------

function countItems(xml) {
  // Count RSS <item> or Atom <entry> elements (with a namespace-tolerant regex).
  const itemMatches = xml.match(/<item(?:\s[^>]*)?>/gi) || [];
  const entryMatches = xml.match(/<entry(?:\s[^>]*)?>/gi) || [];
  return itemMatches.length + entryMatches.length;
}

function looksLikeFeed(xml) {
  return /<rss\b/i.test(xml) || /<feed\b/i.test(xml) || /<rdf:RDF\b/i.test(xml);
}

async function probeFeed(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" },
    });

    if (!res.ok) {
      return { reachable: false, status: res.status, type: res.headers.get("content-type"), items: 0 };
    }

    const body = await res.text();

    if (!looksLikeFeed(body)) {
      return {
        reachable: false,
        status: res.status,
        type: res.headers.get("content-type"),
        items: 0,
        reason: "not a feed (no <rss>/<feed> root)",
      };
    }

    const items = countItems(body);
    if (items === 0) {
      return {
        reachable: false,
        status: res.status,
        type: res.headers.get("content-type"),
        items: 0,
        reason: "parsed as feed but has no <item>/<entry>",
      };
    }

    return {
      reachable: true,
      status: res.status,
      type: res.headers.get("content-type"),
      items,
    };
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    return {
      reachable: false,
      status: aborted ? `TIMEOUT (${timeoutMs}ms)` : "ERROR",
      type: null,
      items: 0,
      reason: aborted ? null : (err && err.message) || String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

// --- main --------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log("Usage: node scripts/check-news.js [--name SUBSTRING] [--timeout MS]");
    return;
  }

  if (!fs.existsSync(MODULE_PATH)) {
    console.error(`Error: ${MODULE_PATH} not found.`);
    process.exit(1);
  }

  const source = fs.readFileSync(MODULE_PATH, "utf8");
  const feeds = extractFeeds(source);

  const targets = feeds.filter(
    (f) => !args.name || f.name.toLowerCase().includes(args.name.toLowerCase()),
  );

  if (targets.length === 0) {
    console.log(`No feeds match --name "${args.name}".`);
    return;
  }

  console.log(`Checking ${targets.length} of ${feeds.length} news feed(s)...\n`);

  let reached = 0;
  let failed = 0;
  const failures = [];

  for (const f of targets) {
    const r = await probeFeed(f.url, args.timeout);
    if (r.reachable) {
      reached++;
      const type = r.type ? `  ${r.type}` : "";
      console.log(`  OK     ${f.name.padEnd(30)} ${String(r.status).padEnd(3)} ${r.items} item(s)${type}`);
    } else {
      failed++;
      failures.push({ name: f.name, url: f.url, status: r.status, reason: r.reason });
      console.error(`  DEAD   ${f.name.padEnd(30)} ${r.status}`);
    }
  }

  console.log(`\nSummary: ${reached} reachable, ${failed} unreachable.`);

  if (failed > 0) {
    console.log("\nUnreachable feeds:");
    for (const f of failures) {
      console.log(`  - ${f.name}\n      ${f.url}\n      [${f.status}]${f.reason ? " " + f.reason : ""}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("check-news failed:", err);
  process.exit(1);
});
