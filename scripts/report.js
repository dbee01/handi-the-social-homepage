#!/usr/bin/env node
/**
 * report.js — daily health report for the Handi Homepage server.
 *
 * Runs all six check scripts against the live server and writes one summary
 * line into the app's own log.txt (via POST /api/log) so it shows up in the
 * authenticated GET /api/log view alongside normal client events.
 *
 * Three of the checks are "remote probes" that hit external hosts directly and
 * don't need the app (radio, mastodon, news). The other three exercise the
 * app's own /api/* endpoints and must target the running server (bus, events,
 * flip). We point everything at BASE so results reflect the real deployment.
 *
 * Usage:
 *     node scripts/report.js                          # default base + write log
 *     node scripts/report.js --base https://senior.handihomepage.com
 *     node scripts/report.js --dry-run                # print summary, don't POST
 *     node scripts/report.js --event morning_report   # override log event name
 *
 * Exit code is non-zero when any check reports a failure, so cron can flag it.
 *
 * No framework, no deps beyond a recent Node (built-in fetch + child_process).
 */

"use strict";

const { execFile } = require("child_process");
const path = require("path");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const DEFAULT_BASE = "https://senior.handihomepage.com";
const SCRIPTS_DIR = __dirname;

// Each check: the script file, args, and whether it targets the app's own
// endpoints (needs the server) vs. external hosts.
const CHECKS = [
  { name: "radio", file: "check-radio.js", args: [], needsServer: false },
  { name: "mastodon", file: "check-mastodon.js", args: [], needsServer: false },
  { name: "news", file: "check-news.js", args: [], needsServer: false },
  { name: "bus", file: "check-bus.js", args: ["--base"], needsServer: true },
  { name: "events", file: "check-events.js", args: ["--base"], needsServer: true },
  { name: "flip", file: "check-flip.js", args: ["--base"], needsServer: true },
];

function parseArgs(argv) {
  const args = { base: DEFAULT_BASE, dryRun: false, event: "morning_report" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") args.base = argv[++i];
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--event") args.event = argv[++i];
  }
  return args;
}

// Run a single check; returns { name, ok, note } where ok reflects the check's
// exit code and note carries a short message.
function runCheck(check, base) {
  const scriptPath = path.join(SCRIPTS_DIR, check.file);
  // The four probes accept --base; the two extract-from-module scripts don't.
  const argv = check.args.includes("--base")
    ? [scriptPath, "--base", base]
    : [scriptPath];

  return new Promise((resolve) => {
    execFileAsync(process.execPath, argv, { timeout: 5 * 60 * 1000, maxBuffer: 10 * 1024 * 1024 })
      .then(({ stdout }) => resolve(summarize(check, 0, stdout)))
      .catch((err) => {
        const code = typeof err.code === "number" ? err.code : 1;
        resolve(summarize(check, code, err.stdout || err.message || ""));
      });
  });
}

// Extract the check's own summary line(s) for a compact note.
function summarize(check, code, output) {
  const ok = code === 0;
  const text = String(output || "");
  const summary = text.split("\n").filter((l) => /summary/i.test(l)).join(" ").trim();
  const lastOk = text.split("\n").filter((l) => /^\s*OK\s+/i.test(l)).slice(-1)[0];
  let note = summary || (ok ? (lastOk || "passed") : "failed");
  if (!ok && summary) note = `${summary} (${
    /\bdead\b/i.test(text) ? "dead" : "failed"
  })`;
  return { name: check.name, ok, note: note.slice(0, 300) };
}

async function postLog(base, event, payload) {
  const url = `${base.replace(/\/+$/, "")}/api/log`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ level: 1, event, details: payload, sid: "report.js" }),
  });
  if (!res.ok) throw new Error(`POST /api/log returned HTTP ${res.status}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const base = args.base.replace(/\/+$/, "");

  console.log(`Handi daily report → ${base}\n`);

  const results = [];
  for (const check of CHECKS) {
    process.stdout.write(`  • ${check.name} ... `);
    const r = await runCheck(check, base);
    results.push(r);
    process.stdout.write(`${r.ok ? "OK" : "FAIL"}\n`);
  }

  const failed = results.filter((r) => !r.ok);
  const passed = results.filter((r) => r.ok);

  // Last line of each probe's Summary + a compact per-check table.
  const summary = {
    ts: new Date().toISOString(),
    base,
    passed: passed.length,
    failed: failed.length,
    checks: results.map((r) => ({ check: r.name, ok: r.ok, note: r.note })),
  };

  console.log(`\nSummary: ${passed.length} passed, ${failed.length} failed.`);
  for (const r of results) {
    console.log(`  ${r.ok ? "  OK  " : " FAIL "} ${r.name.padEnd(9)} ${r.note}`);
  }

  if (args.dryRun) {
    console.log("\n[dry-run] not writing to log.txt");
  } else {
    try {
      await postLog(base, args.event, summary);
      console.log(`\n→ wrote summary to log.txt (event: ${args.event})`);
    } catch (e) {
      console.error(`\n⚠️ could not write summary to log.txt: ${e.message}`);
      // A log-write failure shouldn't hide check failures.
    }
  }

  process.exitCode = failed.length > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error("report.js failed:", err);
  process.exit(1);
});
