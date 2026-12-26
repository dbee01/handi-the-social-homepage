#!/usr/bin/env node
/**
 * mail-cron.mjs — connect to a mailbox over IMAP and write an RSS 2.0 feed.
 *
 * This is the ONLY place mailbox credentials are used. It reads the latest
 * inbox messages (unread markers + sender + subject), then writes a static
 * RSS file the dashboard can consume via the normal `news=Inbox: <url>`
 * pipeline. The dashboard/browser never sees the credentials.
 *
 * Run every few minutes via cron:
 *     0/3 * * * * cd /path/to/app && node scripts/mail-cron.mjs
 *
 * Env:
 *   MAIL_HOST        IMAP host            (default imap.hostinger.com)
 *   MAIL_PORT        IMAP port            (default 993)
 *   MAIL_USER        full email address   (required)
 *   MAIL_PASS        mailbox password     (required)
 *   MAIL_OUT         path to write RSS    (default ../../../../feeds/inbox.xml)
 *   MAIL_MAX         max messages to read (default 8)
 *   MAIL_FEED_TITLE  feed <title>         (default "Inbox")
 *   MAIL_FEED_LINK   feed <link>          (default https://senior.handihomepage.com/)
 */

import { ImapFlow } from "imapflow";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ESM has no `__dirname` — derive it from the module URL.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env the same way server.js does, so Hostinger's env editor (or a
// server-local .env) can supply MAIL_USER / MAIL_PASS without them ever being
// committed to the repo or passed on the cron command line.
function loadEnvFile(envPath) {
  try {
    const content = fsSync.readFileSync(envPath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx < 1) continue;
      const key = trimmed.substring(0, eqIdx).trim();
      let val = trimmed.substring(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
    return true;
  } catch (e) {
    return false;
  }
}
// Candidate .env files, highest priority first (mirrors server.js):
//   1. .env next to this script (repo/deploy copy).
//   2. hbuilds/config/.env — where Hostinger's "Environment Variables" tool
//      actually writes (survives `hbuilds/current` symlink swaps).
//   3. hbuilds/.env — older/simple fallback.
//   (scripts/ -> nodejs -> <uuid> -> versions -> hbuilds)
const envCandidates = [
  path.join(__dirname, ".env"),
  path.join(__dirname, "..", "..", "..", "..", "config", ".env"),
  path.join(__dirname, "..", "..", "..", "..", ".env"),
];
for (const envPath of envCandidates) {
  if (fsSync.existsSync(envPath)) loadEnvFile(envPath);
}

const HOST = process.env.MAIL_HOST || "imap.hostinger.com";
const PORT = Number(process.env.MAIL_PORT || 993);
const USER = process.env.MAIL_USER;
const PASS = process.env.MAIL_PASS;
const OUT =
  process.env.MAIL_OUT ||
  path.resolve(__dirname, "..", "..", "..", "..", "feeds", "inbox.xml");
const MAX = Number(process.env.MAIL_MAX || 8);
const FEED_TITLE = process.env.MAIL_FEED_TITLE || "Inbox";
const FEED_LINK = process.env.MAIL_FEED_LINK || "https://senior.handihomepage.com/";

if (!USER || !PASS) {
  console.error("MAIL_USER and MAIL_PASS must be set");
  process.exit(1);
}

const esc = (s = "") =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const rfc822 = (d) => (d instanceof Date ? d.toUTCString() : "");

const client = new ImapFlow({
  host: HOST,
  port: PORT,
  secure: true,
  auth: { user: USER, pass: PASS },
  logger: false,
  tls: { rejectUnauthorized: true },
});

let unread = 0;
let total = 0;
const items = [];
let error = null;

try {
  await client.connect();
  const lock = await client.getMailboxLock("INBOX");
  try {
    const status = await client.status("INBOX", { unseen: true, messages: true });
    total = status.messages || 0;
    unread = status.unseen ?? 0;

    if (total > 0) {
      const start = Math.max(1, total - (MAX - 1));
      for await (const msg of client.fetch(`${start}:*`, {
        envelope: true,
        flags: true,
        uid: true,
      })) {
        const from = msg.envelope?.from?.[0] || {};
        items.push({
          subject: msg.envelope?.subject || "(no subject)",
          from: from.address || "",
          fromName: from.name || "",
          date: msg.envelope?.date || null,
          unread: !msg.flags?.has("\\Seen"),
          messageId: msg.envelope?.messageId || `uid-${msg.uid}`,
        });
      }
    }
  } finally {
    lock.release();
  }
} catch (err) {
  error = err.message;
  console.error("mail-cron error:", error);
} finally {
  try {
    await client.logout();
  } catch {}
}

items.reverse(); // newest first

const header = error
  ? `<description>Mail fetch failed: ${esc(error)}</description>`
  : `<description>${unread} unread · ${total} total</description>`;

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${esc(FEED_TITLE)}</title>
    <link>${esc(FEED_LINK)}</link>
    ${header}
    <lastBuildDate>${rfc822(new Date())}</lastBuildDate>
${items
  .map(
    (m) => `    <item>
      <title>${m.unread ? "● " : ""}${esc(m.subject)}</title>
      <description>${esc(m.fromName || m.from)}${m.unread ? " (unread)" : ""}</description>
      <pubDate>${rfc822(m.date)}</pubDate>
      <guid isPermaLink="false">${esc(m.messageId)}</guid>
    </item>`,
  )
  .join("\n")}
  </channel>
</rss>
`;

await fs.mkdir(path.dirname(OUT), { recursive: true });
await fs.writeFile(OUT, xml, "utf8");
console.log(`wrote ${OUT}: ${unread} unread / ${total} total`);
