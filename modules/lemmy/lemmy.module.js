/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// modules/lemmy/lemmy.module.js
// FILTER & DISPLAY: read a Lemmy community RSS feed and show its posts (image,
// title, description) with a link back to the source, plus left/right scroll
// buttons. Mirrors the Flip module exactly.
import { loadSettings } from "../../js/core/settings.js";

const MEDIA_NS = "http://search.yahoo.com/mrss/";

// Known Lemmy instances the user can pick from in Settings. The community input
// plus this server combine into a feed URL like:
//   https://<server>/feeds/c/<community>.xml?sort=Active
const LEMONY_SERVERS = [
  "lemmy.world",
  "lemmy.zip",
  "lemmy.ml",
  "lemmy.ca",
  "feddit.org",
  "programming.dev",
  "feddit.uk",
  "lemmy.today",
  "aussie.zone",
  "feddit.nl",
  "startrek.website",
  "lemmy.cafe",
  "lemmy.nz",
  "feddit.it",
  "lemmy.wtf",
  "europe.pub",
  "lemmy.radio",
  "lemmy.nl",
];

function textOf(el, tag) {
  const nodes = el.getElementsByTagName(tag);
  return nodes.length ? (nodes[0].textContent || "").trim() : "";
}

function imageOf(item) {
  const media = item.getElementsByTagNameNS(MEDIA_NS, "content");
  if (media.length) {
    const u = media[0].getAttribute("url");
    if (u) return u;
  }
  const thumbs = item.getElementsByTagNameNS(MEDIA_NS, "thumbnail");
  if (thumbs.length) {
    const u = thumbs[0].getAttribute("url");
    if (u) return u;
  }
  return "";
}

function channelImageOf(channel) {
  const img = channel.querySelector("image > url");
  return img ? (img.textContent || "").trim() : "";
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
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Trim a description to the first 20 words so cards show a short teaser only.
function truncateWords(text) {
  if (!text) return "";
  const words = String(text).trim().split(/\s+/);
  if (words.length <= 20) return String(text).trim();
  return words.slice(0, 20).join(" ") + "…";
}

// Lemmy feeds identify the author as an actor URL like
//   https://lemmy.ml/u/unknowablenight@piefed.social
// This returns { name, url } where `name` is the bare username and `url` is
// the profile link to wrap it in. Falls back to showing the raw value as text.
function authorLinkOf(raw) {
  if (!raw) return { name: "", url: "" };
  const value = decodeEntities(raw).trim();
  // Actor URL: https://host/u/user@instance (or /u/user)
  const m = value.match(/^(https?:\/\/[^\s]+\/u\/([^\s]+))\s*$/i);
  if (m) {
    let name = m[2];
    // Drop any trailing slash/query and reduce "user@instance" to "user".
    name = name.replace(/[\/?#].*$/, "").replace(/@.*$/, "");
    if (name) return { name, url: m[1] };
  }
  // A bare @user@instance or user@instance handle (no URL).
  const handle = value.replace(/^@/, "");
  if (handle && value.charAt(0) === "@") {
    return { name: handle.replace(/@.*$/, ""), url: "" };
  }
  return { name: value, url: "" };
}

function parseLemmyFeed(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  if (doc.querySelector("parsererror")) return { info: null, items: [] };
  const channel = doc.querySelector("channel");
  const info = channel
    ? {
        title: decodeEntities(textOf(channel, "title")),
        link: textOf(channel, "link"),
        description: decodeEntities(stripHtml(textOf(channel, "description"))),
        image: channelImageOf(channel),
      }
    : null;
  const items = doc.getElementsByTagName("item");
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const title = textOf(item, "title");
    const link = textOf(item, "link");
    if (!title && !link) continue;
    let creator = "";
    const dc = item.getElementsByTagName("dc:creator");
    if (dc.length) creator = dc[0].textContent || "";
    out.push({
      title: decodeEntities(title),
      link,
      description: decodeEntities(stripHtml(textOf(item, "description"))),
      image: imageOf(item),
      source: decodeEntities(creator || textOf(item, "author")),
      pubDate: formatDate(textOf(item, "pubDate")),
      author: decodeEntities(textOf(item, "author") || creator),
    });
  }
  return { info, items: out };
}

async function fetchLemmyFeed(url) {
  const resp = await fetch("/api/feed?url=" + encodeURIComponent(url));
  if (!resp.ok) return { info: null, items: [] };
  const text = await resp.text();
  return parseLemmyFeed(text);
}

// Ensure a server value is a bare hostname (strip protocol/path).
function normalizeServer(value) {
  value = (value || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return value.replace(/\/.*$/, "");
}

// Ensure a community value is a bare community name (strip leading "!"/"/").
function normalizeCommunity(value) {
  value = (value || "").trim().replace(/^[!\/]+/, "");
  if (/^https?:\/\//i.test(value)) {
    try {
      const u = new URL(value);
      const m = u.pathname.match(/\/c\/([^/]+)/);
      if (m) value = m[1];
    } catch (e) {}
  }
  return value.replace(/^[!]/, "").trim();
}

// Build the Lemmy community RSS URL from a server + community.
function lemmyFeedUrl(server, community) {
  server = normalizeServer(server);
  community = normalizeCommunity(community);
  if (!server || !community) return "";
  return `https://${server}/feeds/c/${encodeURIComponent(community)}.xml?sort=Active`;
}

function lemmyLabelOf(url) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/c\/([^/]+)/);
    const c = m ? decodeURIComponent(m[1]) : "";
    return `!${c}@${u.hostname.replace(/^www\./, "")}`;
  } catch (e) {
    return "";
  }
}

export default async function initLemmy(container) {
  const t = window.t || function (k, e) { return e || k; };

  // Mobile: the scroller's 46px side margins reserve room for the ‹ › arrow
  // buttons; on narrow screens that wastes width, so widen the scroller by
  // collapsing those margins. Injected once per page, theme-independent.
  if (!document.getElementById("lemmy-mobile-style")) {
    var ms = document.createElement("style");
    ms.id = "lemmy-mobile-style";
    ms.textContent =
      "@media (max-width: 640px) { .lemmy-scroller { margin-left: 0 !important; margin-right: 0 !important; } }";
    (document.head || document.documentElement).appendChild(ms);
  }

  const pinBtn = container.querySelector(".pin-btn");
  container.innerHTML = "";
  if (pinBtn) container.appendChild(pinBtn);

  const title = document.createElement("div");
  title.className = "panel-title";
  const name =
    window.LANG && window.LANG.modules && window.LANG.modules.lemmy
      ? window.LANG.modules.lemmy.name
      : "Lemmy";
  title.innerHTML = '<i class="fa-solid fa-people-group"></i> ' + name;
  container.appendChild(title);

  const content = document.createElement("div");
  content.className = "lemmy-content";
  content.style.cssText = "display:flex;flex-direction:column;gap:10px;width:100%;";
  container.appendChild(content);

  const parentItem = container.closest(".dashboard-item");
  if (parentItem) parentItem.dataset.module = "lemmy";

  let server = "";
  let community = "";
  try {
    const s = loadSettings();
    server = (s.lemmy && s.lemmy.server) || "";
    community = (s.lemmy && s.lemmy.community) || "";
  } catch (e) {}

  const feedUrl = lemmyFeedUrl(server, community);

  if (!feedUrl) {
    content.innerHTML =
      '<div class="module-empty"><i class="fa-solid fa-people-group"></i><p>' +
      t("d_lemmyConfigure", "Add a Lemmy server and community in Settings.") +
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
    const parsed = await fetchLemmyFeed(feedUrl);
    feedInfo = parsed.info;
    items = parsed.items;
  } catch (err) {
    console.error("Lemmy feed error:", err);
    items = [];
  }
  content.innerHTML = "";

  if (!items.length) {
    content.innerHTML =
      '<div class="module-empty"><i class="fa-solid fa-people-group"></i><p>' +
      t("d_lemmyEmpty", "No posts found.") +
      "</p></div>";
    return function () {};
  }

  // Source bar: community + change source.
  const sourceBar = document.createElement("div");
  sourceBar.style.cssText =
    "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;";
  sourceBar.innerHTML =
    '<small style="opacity:0.7;">' +
    escapeHtml(lemmyLabelOf(feedUrl)) +
    "</small>" +
    '<button id="lemmyChangeSource" style="background:none;border:none;cursor:pointer;font-size:0.85rem;opacity:0.6;color:inherit;" title="' +
    t("d_changeSource", "Change source") +
    '"><i class="fa-solid fa-rotate-right"></i> ' +
    t("d_changeSource", "Source") +
    "</button>";
  const lemmyChangeBtn = sourceBar.querySelector("#lemmyChangeSource");
  if (lemmyChangeBtn)
    lemmyChangeBtn.onclick = function () {
      goSettings("lemmy");
    };
  content.appendChild(sourceBar);

  // Feed info card.
  if (feedInfo && (feedInfo.title || feedInfo.image || feedInfo.link)) {
    const infoCard = document.createElement("div");
    infoCard.className = "lemmy-info";
    infoCard.style.cssText =
      "display:flex;gap:12px;align-items:flex-start;margin:0 0 10px;padding:16px;border-radius:10px;" +
      "border:1px solid color-mix(in srgb, var(--topbar-accent, #0047cc) 25%, transparent);" +
      "background:color-mix(in srgb, var(--topbar-accent, #0047cc) 5%, transparent);";
    let infoHtml = "";
    if (feedInfo.image)
      infoHtml +=
        '<img src="' + escapeHtml(feedInfo.image) +
        '" alt="" loading="lazy" style="width:88px;height:88px;border-radius:8px;object-fit:cover;flex-shrink:0;" onerror="this.style.display=\'none\'"/>';
    infoHtml += '<div style="min-width:0;flex:1;">';
    if (feedInfo.title)
      infoHtml +=
        '<div style="font-weight:700;font-size:1.05rem;line-height:1.3;">' +
        escapeHtml(feedInfo.title) + "</div>";
    const desc = feedInfo.description || "";
    if (desc)
      infoHtml +=
        '<div style="font-size:0.9rem;line-height:1.4;opacity:0.85;margin-top:6px;">' +
        escapeHtml(truncateWords(desc)) + "</div>";
    if (feedInfo.link)
      infoHtml +=
        '<a href="' + escapeHtml(feedInfo.link) +
        '" target="_blank" rel="noopener" style="display:inline-block;margin-top:8px;font-size:0.9rem;font-weight:700;">' +
        t("d_website", "Website") + " ↗</a>";
    infoHtml += "</div>";
    infoCard.innerHTML = infoHtml;
    content.appendChild(infoCard);
  }

  function makeCard(item) {
    const card = document.createElement("div");
    card.className = "lemmy-card";
    card.style.cssText =
      "flex:0 0 100%;display:flex;flex-direction:column;border-radius:12px;" +
      "overflow:hidden;background:transparent;color:inherit;scroll-snap-align:start;padding:16px;text-align:center;";

    if (item.image) {
      const img = document.createElement("img");
      img.className = "lemmy-card-media";
      img.loading = "lazy";
      img.style.cssText =
        "width:100%;height:var(--media-height);object-fit:contain;" +
        "display:block;border-radius:8px;cursor:pointer;";
      img.src = item.image;
      img.onerror = function () {
        img.onerror = null;
        img.style.display = "none";
      };
      card.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "lemmy-card-media";
      ph.style.cssText =
        "width:100%;height:var(--media-height);border-radius:8px;cursor:pointer;" +
        "background-color:color-mix(in srgb, var(--topbar-accent, #0047cc) 8%, transparent);";
      card.appendChild(ph);
    }

    const body = document.createElement("div");
    body.style.cssText = "padding:0;display:flex;flex-direction:column;gap:12px;flex:1;";

    if (item.source || item.pubDate) {
      const metaTop = document.createElement("div");
      metaTop.style.cssText = "display:flex;justify-content:center;gap:12px;";
      const author = authorLinkOf(item.source || item.author);
      const org = document.createElement("div");
      if (author.url) {
        const link = document.createElement("a");
        link.href = author.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = author.name;
        org.appendChild(link);
      } else {
        org.textContent = author.name || "";
      }
      const date = document.createElement("div");
      date.textContent = item.pubDate || "";
      metaTop.appendChild(org);
      metaTop.appendChild(date);
      body.appendChild(metaTop);
    }

    if (item.title) {
      const h = document.createElement("h3");
      h.style.cssText =
        "margin:0;padding-top:4px;font-size:var(--font-size);font-weight:700;line-height:1.25;";
      if (item.link) {
        const a = document.createElement("a");
        a.className = "lemmy-card-link";
        a.href = item.link;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = item.title;
        h.appendChild(a);
      } else {
        h.textContent = item.title;
      }
      body.appendChild(h);
    }

    if (item.description) {
      const d = document.createElement("p");
      d.style.cssText =
        "margin:0;font-size:var(--font-size);color:rgb(71, 85, 100);line-height:1.35;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-weight:normal;";
      d.textContent = truncateWords(item.description);
      body.appendChild(d);
    }

    card.appendChild(body);
    return card;
  }

  function scrollByCards(dir) {
    const amount = (scroller.clientWidth || 320) * 0.8;
    scroller.scrollBy({ left: dir * amount, behavior: "smooth" });
    if (window.refreshDashboardLayout) window.refreshDashboardLayout();
  }

  const toolbar = document.createElement("div");
  toolbar.style.cssText =
    "display:flex;align-items:center;gap:8px;width:100%;position:relative;";

  const leftBtn = document.createElement("button");
  leftBtn.className = "lemmy-scroll-btn";
  leftBtn.setAttribute("aria-label", t("d_scrollLeft", "Scroll left"));
  leftBtn.textContent = "‹";
  leftBtn.style.cssText =
    "flex-shrink:0;width:40px;height:40px;border-radius:50%;border:1px solid #cbd5e1;" +
    "background:#fff;cursor:pointer;font-size:1.4rem;line-height:1;color:#334155;";
  leftBtn.addEventListener("click", function () { scrollByCards(-1); });

  const scroller = document.createElement("div");
  scroller.className = "lemmy-scroller";
  scroller.style.cssText =
    "flex:1;display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;" +
    "padding:4px 2px;scrollbar-width:thin;margin:0 46px;";
  items.forEach(function (item) { scroller.appendChild(makeCard(item)); });

  const rightBtn = document.createElement("button");
  rightBtn.className = "lemmy-scroll-btn";
  rightBtn.setAttribute("aria-label", t("d_scrollRight", "Scroll right"));
  rightBtn.textContent = "›";
  rightBtn.style.cssText = leftBtn.style.cssText;
  rightBtn.addEventListener("click", function () { scrollByCards(1); });

  // Click a card's media (image or placeholder) to advance to the next card.
  scroller.addEventListener("click", function (e) {
    if (e.target.closest(".lemmy-card-media")) scrollByCards(1);
  });

  toolbar.appendChild(leftBtn);
  toolbar.appendChild(scroller);
  toolbar.appendChild(rightBtn);
  content.appendChild(toolbar);

  return function () {};
}
