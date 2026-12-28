/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// modules/email/email.module.js
// DISPLAY: read an inbox RSS feed (produced by scripts/mail-cron.js from a
// Hostinger mailbox) and show the latest unread mail as a News-style carousel.
// This module never touches mailbox credentials — only the cron job does.
import { loadSettings } from "../../js/core/settings.js";

function textOf(el, tag) {
  const nodes = el.getElementsByTagName(tag);
  return nodes.length ? (nodes[0].textContent || "").trim() : "";
}

function stripHtml(html) {
  return (html || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function decodeEntities(str) {
  if (!str) return "";
  const d = document.createElement("div");
  d.innerHTML = str;
  return (d.textContent || d.innerText || "").trim();
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str).replace(
    /[&<>"']/g,
    (m) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m],
  );
}

function formatDate(raw) {
  if (!raw) return "";
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function parseFeed(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  if (doc.querySelector("parsererror")) return { info: null, items: [] };
  const channel = doc.querySelector("channel");
  const info = channel
    ? {
        title: decodeEntities(textOf(channel, "title")),
        description: decodeEntities(stripHtml(textOf(channel, "description"))),
      }
    : null;
  const items = doc.getElementsByTagName("item");
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const subject = textOf(it, "title");
    const sender = textOf(it, "description");
    if (!subject && !sender) continue;
    out.push({
      subject: decodeEntities(subject),
      sender: decodeEntities(sender),
      pubDate: formatDate(textOf(it, "pubDate")),
    });
  }
  return { info, items: out };
}

async function fetchFeed(url) {
  // The inbox feed is the app's OWN /feeds/inbox.xml. Fetching it through
  // /api/feed would make the server call back into itself (Passenger/LiteSpeed
  // round-trip), which fails and 502s. Same-origin URLs are fetched directly.
  try {
    const u = new URL(url, window.location.origin);
    if (u.origin === window.location.origin) {
      const resp = await fetch(u.href, { cache: "no-store" });
      return resp.ok ? parseFeed(await resp.text()) : { info: null, items: [] };
    }
  } catch (e) {}
  const resp = await fetch("/api/feed?url=" + encodeURIComponent(url));
  if (!resp.ok) return { info: null, items: [] };
  return parseFeed(await resp.text());
}

export default async function initEmail(container) {
  const t = window.t || function (k, e) { return e || k; };

  // Mobile: the email view's 46px side margins reserve room for the ‹ › arrow
  // buttons; on narrow screens that wastes width, so widen the view by
  // collapsing those margins. Injected once per page, theme-independent.
  if (!document.getElementById("email-mobile-style")) {
    var ms = document.createElement("style");
    ms.id = "email-mobile-style";
    ms.textContent =
      "@media (max-width: 640px) { .email-post-view { margin-left: 0 !important; margin-right: 0 !important; } }";
    (document.head || document.documentElement).appendChild(ms);
  }

  const pinBtn = container.querySelector(".pin-btn");
  container.innerHTML = "";
  if (pinBtn) container.prepend(pinBtn);

  const title = document.createElement("div");
  title.className = "panel-title";
  const name =
    window.LANG && window.LANG.modules && window.LANG.modules.email
      ? window.LANG.modules.email.name
      : "Email";
  title.innerHTML = '<i class="fa-solid fa-envelope"></i> ' + name;
  container.appendChild(title);

  const content = document.createElement("div");
  content.className = "email-content";
  content.style.cssText = "display:flex;flex-direction:column;gap:10px;width:100%;";
  container.appendChild(content);

  const parentItem = container.closest(".dashboard-item");
  if (parentItem) parentItem.dataset.module = "email";

  let feedUrl = "";
  try {
    const s = loadSettings();
    feedUrl = (s.email && s.email.feedUrl) || "";
  } catch (e) {}

  if (!feedUrl) {
    content.innerHTML =
      '<div class="module-empty"><i class="fa-solid fa-envelope"></i><p>' +
      t("d_emailConfigure", "Add your inbox RSS feed URL in Settings.") +
      "</p></div>";
    return function () {};
  }

  content.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:center;gap:8px;padding:20px;color:#64748b;">' +
    '<i class="fa-solid fa-spinner fa-spin"></i> ' +
    t("d_loading", "Loading...") +
    "</div>";

  let feedInfo = null;
  let items = [];
  try {
    const parsed = await fetchFeed(feedUrl);
    feedInfo = parsed.info;
    items = parsed.items;
  } catch (err) {
    console.error("Email feed error:", err);
    items = [];
  }
  content.innerHTML = "";

  if (!items.length) {
    content.innerHTML =
      '<div class="module-empty"><i class="fa-solid fa-envelope"></i><p>' +
      t("d_emailEmpty", "No unread emails.") +
      "</p></div>";
    return function () {};
  }

  // Source bar.
  const sourceBar = document.createElement("div");
  sourceBar.style.cssText =
    "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;";
  sourceBar.innerHTML =
    '<small style="opacity:0.7;">' +
    escapeHtml((feedInfo && feedInfo.title) || "Inbox") +
    "</small>" +
    '<button id="emailChangeSource" style="background:none;border:none;cursor:pointer;font-size:0.85rem;opacity:0.6;color:inherit;" title="' +
    t("d_changeSource", "Change source") +
    '"><i class="fa-solid fa-rotate-right"></i> ' +
    t("d_changeSource", "Source") +
    "</button>";
  const changeBtn = sourceBar.querySelector("#emailChangeSource");
  if (changeBtn) changeBtn.onclick = function () { goSettings("email"); };
  content.appendChild(sourceBar);

  const currentIndex = { value: 0 };

  const carousel = document.createElement("div");
  carousel.style.cssText = "display:flex;align-items:center;gap:8px;width:100%;position:relative;";

  const leftBtn = document.createElement("button");
  leftBtn.className = "email-scroll-btn";
  leftBtn.textContent = "‹";
  leftBtn.style.cssText =
    "flex-shrink:0;width:40px;height:40px;border-radius:50%;border:1px solid #cbd5e1;" +
    "background:#fff;cursor:pointer;font-size:1.4rem;line-height:1;color:#334155;";
  leftBtn.setAttribute("aria-label", t("d_scrollLeft", "Previous email"));

  const view = document.createElement("div");
  view.className = "email-post-view";
  view.style.cssText = "flex:1;min-width:0;margin:0 46px;";

  const rightBtn = document.createElement("button");
  rightBtn.className = "email-scroll-btn";
  rightBtn.textContent = "›";
  rightBtn.style.cssText = leftBtn.style.cssText;
  rightBtn.setAttribute("aria-label", t("d_scrollRight", "Next email"));

  carousel.appendChild(leftBtn);
  carousel.appendChild(view);
  carousel.appendChild(rightBtn);
  content.appendChild(carousel);

  function renderOne() {
    const it = items[currentIndex.value];
    if (!it) { view.innerHTML = ""; return; }
    const unread = String(it.subject || "").startsWith("●");
    view.innerHTML = `
      <div class="email-item" style="margin-bottom:0;padding:16px;border-radius:12px;display:flex;flex-direction:column;gap:12px;text-align:center;">
        <div style="font-size:1.3rem;"><i class="fa-solid ${unread ? "fa-envelope" : "fa-envelope-open"}"></i></div>
        <h3 style="margin:0;line-height:1.25;font-size:var(--font-size);">${escapeHtml(it.subject || "(no subject)")}</h3>
        ${it.sender ? '<div style="margin:0;line-height:1.35;font-size:var(--font-size);opacity:0.8;">' + escapeHtml(it.sender) + "</div>" : ""}
        ${it.pubDate ? '<div style="font-size:0.85rem;opacity:0.65;">' + escapeHtml(it.pubDate) + "</div>" : ""}
        <div style="font-size:0.85rem;opacity:0.65;">${(currentIndex.value + 1)} / ${items.length}</div>
      </div>
    `;
  }

  function go(dir) {
    if (!items.length) return;
    currentIndex.value = (currentIndex.value + dir + items.length) % items.length;
    renderOne();
    if (window.refreshDashboardLayout) window.refreshDashboardLayout();
  }

  leftBtn.addEventListener("click", function () { go(-1); });
  rightBtn.addEventListener("click", function () { go(1); });

  // Click the item to advance.
  view.addEventListener("click", function (e) {
    if (e.target.closest(".email-item")) go(1);
  });

  // Swipe left/right (touch + mouse drag).
  (function addSwipe() {
    let startX = null, startY = null;
    view.addEventListener("touchstart", function (e) {
      startX = e.touches[0].clientX; startY = e.touches[0].clientY;
    }, { passive: true });
    view.addEventListener("touchend", function (e) {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      startX = startY = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    });
    view.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse") { startX = e.clientX; startY = e.clientY; }
    });
    view.addEventListener("pointerup", function (e) {
      if (startX === null || e.pointerType !== "mouse") return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      startX = startY = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    });
  })();

  renderOne();

  return function () {};
}
