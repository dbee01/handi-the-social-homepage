#!/usr/bin/env node
/**
 * check-feeds.js — validate arbitrary feeds (RSS 2.0, Atom, RSS 1.0/RDF, JSON Feed).
 *
 * Unlike the single-module checkers (check-news, check-flip, …), this is a
 * general validator: point it at any feed URL(s) and it fetches each one,
 * detects its format, and reports whether it is a well-formed feed with at
 * least one entry.
 *
 * Usage:
 *     node scripts/check-feeds.js "https://example.com/feed.xml"
 *     node scripts/check-feeds.js --url A --url B
 *     node scripts/check-feeds.js --file feeds.txt        # one URL per line
 *     node scripts/check-feeds.js --module news           # auto-discover a module's feeds
 *     node scripts/check-feeds.js --json
 *     node scripts/check-feeds.js --timeout 10000
 *
 * Supported formats:
 *   - RSS 2.0            (<rss>…<channel>…<item>)
 *   - Atom               (<feed>…<entry>)
 *   - RSS 1.0 / RDF      (<rdf:RDF>…<item>)
 *   - JSON Feed          (application/feed+json; { items: [...] })
 *
 * No framework, no deps beyond a recent Node (built-in fetch + AbortController).
 */

"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_TIMEOUT_MS = 8000;

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = {
    urls: [],
    file: null,
    module: null,
    timeout: DEFAULT_TIMEOUT_MS,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--url") args.urls.push(argv[++i]);
    else if (a === "--file") args.file = argv[++i];
    else if (a === "--module") args.module = argv[++i];
    else if (a === "--timeout") args.timeout = parseInt(argv[++i], 10) || DEFAULT_TIMEOUT_MS;
    else if (a === "--json") args.json = true;
    else if (a === "-h" || a === "--help") args.help = true;
    else if (!a.startsWith("-")) args.urls.push(a);
  }
  return args;
}

// ---------------------------------------------------------------------------
// Feed source discovery
// ---------------------------------------------------------------------------

// Known module arrays, mapped to (file, array-name, property-names). Adding a
// module here makes its feeds auto-discoverable via --module <key>.
const KNOWN_MODULES = {
  news: {
    file: path.join(__dirname, "..", "modules", "news", "news.module.js"),
    array: "NEWS_FEEDS",
    nameKey: "name",
    urlKey: "url",
  },
};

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

// Pull `name:` / `url:` pairs out of a `const ARRAY = [ ... ]` in a module file.
function extractFromModule(filePath, arrayName, nameKey, urlKey) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${filePath} not found`);
  }
  const source = fs.readFileSync(filePath, "utf8");

  const start = source.indexOf(`const ${arrayName} = [`) !== -1
    ? source.indexOf(`const ${arrayName} = [`)
    : source.indexOf(`${arrayName} = [`);
  if (start === -1) {
    throw new Error(`Could not find \`${arrayName} = [\` in ${filePath}`);
  }

  const open = source.indexOf("[", start);
  const close = matchingBracket(source, open);
  if (close === -1) {
    throw new Error(`Could not find the closing \`]\` of ${arrayName}`);
  }

  const body = source.slice(open + 1, close);

  const feeds = [];
  const re = new RegExp(
    `${nameKey}\\s*:\\s*"([^"]+)"[\\s\\S]*?${urlKey}\\s*:\\s*"([^"]+)"`,
    "g",
  );
  let m;
  while ((m = re.exec(body)) !== null) {
    feeds.push({ name: m[1], url: m[2] });
  }
  return feeds;
}

function collectFeeds(args) {
  const feeds = [];

  // 1) Explicit --url args / positional URLs.
  for (const u of args.urls) {
    feeds.push({ name: u, url: u });
  }

  // 2) A file with one URL per line (blank lines and #-comments ignored).
  if (args.file) {
    if (!fs.existsSync(args.file)) {
      throw new Error(`--file ${args.file} not found`);
    }
    const lines = fs.readFileSync(args.file, "utf8").split("\n");
    for (let line of lines) {
      line = line.trim();
      if (!line || line.startsWith("#")) continue;
      feeds.push({ name: line, url: line });
    }
  }

  // 3) Auto-discover a module's feed array.
  if (args.module) {
    const mod = KNOWN_MODULES[args.module];
    if (!mod) {
      throw new Error(
        `Unknown --module "${args.module}". Known modules: ${Object.keys(KNOWN_MODULES).join(", ")}`,
      );
    }
    const discovered = extractFromModule(mod.file, mod.array, mod.nameKey, mod.urlKey);
    feeds.push(...discovered);
  }

  return feeds;
}

// ---------------------------------------------------------------------------
// Feed detection + validation
// ---------------------------------------------------------------------------

// Classify a response body into a feed format, or null if it isn't a feed.
function detectFormat(body, contentType) {
  const ct = (contentType || "").toLowerCase();

  // JSON Feed — signalled by content type OR a JSON body with `items`.
  if (ct.includes("json") || (body || "").trim().startsWith("{")) {
    try {
      const obj = JSON.parse(body);
      if (obj && (Array.isArray(obj.items) || obj.version || obj.title)) {
        return "jsonfeed";
      }
    } catch (_) {
      /* not JSON after all */
    }
  }

  // Atom before RSS because `<feed>` can be an element name in both.
  if (/<feed\b[^>]*(?:xmlns=[^>]*atom|xmlns=[^>]*"http:\/\/www\.w3\.org\/2005\/Atom)[^>]*>|<feed\b/i.test(body) && /<entry\b(?:\s[^>]*)?>|<feed\b/i.test(body)) {
    return "atom";
  }
  if (/<rss\b/i.test(body)) return "rss";
  if (/<rdf:RDF\b/i.test(body) || /<RDF\b/i.test(body)) return "rdf";
  return null;
}

// Count entries and extract the feed title for each format.
function summarize(body, format) {
  switch (format) {
    case "rss":
    case "rdf": {
      const items = (body.match(/<item(?:\s[^>]*)?>/gi) || []).length;
      const title = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i.exec(body);
      return { items, title: title ? decodeEntities(title[1].trim()) : null };
    }
    case "atom": {
      const entries = (body.match(/<entry(?:\s[^>]*)?>/gi) || []).length;
      const title = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i.exec(body);
      return { items: entries, title: title ? decodeEntities(title[1].trim()) : null };
    }
    case "jsonfeed": {
      const obj = JSON.parse(body);
      const items = Array.isArray(obj.items) ? obj.items.length : 0;
      return { items, title: obj.title || null };
    }
    default:
      return { items: 0, title: null };
  }
}

function decodeEntities(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

async function probeFeed(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        accept:
          "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, application/json, */*",
      },
    });

    const contentType = res.headers.get("content-type") || "";

    if (!res.ok) {
      return { ok: false, status: res.status, reason: `HTTP ${res.status}`, format: null };
    }

    const body = await res.text();
    const format = detectFormat(body, contentType);

    if (!format) {
      return {
        ok: false,
        status: res.status,
        reason: "unrecognised format (not RSS/Atom/RDF/JSON Feed)",
        format: null,
      };
    }

    const { items, title } = summarize(body, format);
    if (items === 0) {
      return {
        ok: false,
        status: res.status,
        reason: `parsed as ${format} but has no entries`,
        format,
      };
    }

    return {
      ok: true,
      status: res.status,
      format,
      items,
      title,
      reason: null,
    };
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    return {
      ok: false,
      status: aborted ? `TIMEOUT (${timeoutMs}ms)` : "ERROR",
      reason: aborted ? null : (err && err.message) || String(err),
      format: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(
      "Usage: node scripts/check-feeds.js [URL... | --url URL | --file FILE | --module news] [--json] [--timeout MS]",
    );
    console.log("Validates RSS 2.0, Atom, RSS 1.0/RDF and JSON Feed.");
    console.log("\nOptions:");
    console.log("  URL                 one or more feed URLs (positional)");
    console.log("  --url URL           add a feed URL");
    console.log("  --file FILE         read URLs from a file (one per line)");
    console.log("  --module NAME       auto-discover a module's feeds (news)");
    console.log("  --timeout MS        per-feed timeout (default 8000)");
    console.log("  --json              emit machine-readable results");
    return;
  }

  let feeds;
  try {
    feeds = collectFeeds(args);
  } catch (e) {
    console.error("Error: " + e.message);
    process.exit(1);
  }

  if (feeds.length === 0) {
    console.error("Error: no feeds supplied. Provide a URL, --url, --file, or --module.");
    process.exit(1);
  }

  console.log(`Validating ${feeds.length} feed(s)...\n`);

  const results = [];
  let failed = 0;

  for (const f of feeds) {
    const r = await probeFeed(f.url, args.timeout);
    const record = { name: f.name, url: f.url, ...r };
    results.push(record);

    if (r.ok) {
      const title = r.title ? `  "${r.title}"` : "";
      console.log(
        `  OK     ${(f.name !== f.url ? f.name : shortUrl(f.url)).padEnd(34)} ${String(r.status).padEnd(3)} ${r.format.padEnd(9)} ${r.items} item(s)${title}`,
      );
    } else {
      failed++;
      console.error(
        `  DEAD   ${(f.name !== f.url ? f.name : shortUrl(f.url)).padEnd(34)} ${r.status}${r.reason ? "  " + r.reason : ""}`,
      );
    }
  }

  console.log(`\nSummary: ${results.length - failed} valid, ${failed} invalid.`);

  if (failed > 0) {
    console.log("\nInvalid feeds:");
    for (const r of results.filter((x) => !x.ok)) {
      console.log(`  - ${r.name !== r.url ? r.name + " — " : ""}${r.url}\n      [${r.status}]${r.reason ? " " + r.reason : ""}`);
    }
  }

  if (args.json) {
    console.log(JSON.stringify({ results }, null, 2));
  }

  if (failed > 0) process.exitCode = 1;
}

function shortUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname + u.pathname;
  } catch (_) {
    return url;
  }
}

main().catch((err) => {
  console.error("check-feeds failed:", err);
  process.exit(1);
});
