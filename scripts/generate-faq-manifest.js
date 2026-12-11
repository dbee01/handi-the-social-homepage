/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 */
// scripts/generate-faq-manifest.js
// Builds data/faq/manifest.json from the individual FAQ files.
//
// Each FAQ lives in its own JSON file under data/faq/ (one question per file).
// This script scans that folder, extracts the summary fields the client needs
// to render the quick-question chips and drive keyword search, and writes a
// single manifest.json the browser can fetch in one request (browsers cannot
// list directories, so the manifest is the entry point).
//
// Run after adding/editing FAQ files:
//     node scripts/generate-faq-manifest.js
//
// The manifest shape (per entry):
//   { id, category, shortLabel, question, keywords }

const fs = require("fs");
const path = require("path");

const FAQ_DIR = path.join(__dirname, "..", "data", "faq");
const OUT_FILE = path.join(FAQ_DIR, "manifest.json");

function main() {
  if (!fs.existsSync(FAQ_DIR)) {
    console.error("FAQ directory not found:", FAQ_DIR);
    process.exit(1);
  }

  const entries = [];
  const files = fs
    .readdirSync(FAQ_DIR)
    .filter((f) => f.endsWith(".json") && f !== "manifest.json")
    .sort();

  for (const file of files) {
    const full = path.join(FAQ_DIR, file);
    let data;
    try {
      data = JSON.parse(fs.readFileSync(full, "utf8"));
    } catch (e) {
      console.error("Skipping invalid JSON:", file, "(" + e.message + ")");
      continue;
    }
    if (!data.id || !data.question) {
      console.error("Skipping (missing id/question):", file);
      continue;
    }
    entries.push({
      id: data.id,
      category: data.category || "Other",
      shortLabel: data.shortLabel || data.question,
      question: data.question,
      keywords: Array.isArray(data.keywords) ? data.keywords : [],
    });
  }

  entries.sort((a, b) =>
    (a.category + a.shortLabel).localeCompare(b.category + b.shortLabel),
  );

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    count: entries.length,
    entries,
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(
    "Wrote " + OUT_FILE + " (" + entries.length + " FAQ entries)",
  );
}

main();
