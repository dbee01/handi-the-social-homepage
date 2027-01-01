/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// modules/support/support.module.js
// Support module — renders the handi-pack &support HTML, or the configured
// support image/title/description/link from Settings. With nothing
// configured the element stays empty.
import { loadSettings } from "../../js/core/settings.js";
import { initF1Countdown } from "./f1-countdown.module.js";

const PREMIUM_URL = "https://buy.stripe.com/14AbJ05WbgWM73pbIfdUY00";

// Escape pack metadata before injecting it — it originates from URL params.
// A bare `&` is escaped to `&amp;`, but existing HTML entities (&amp;, &#x274C;,
// &#10060;, named entities like &nbsp;) are left intact so characters such as
// emoji encoded as entities still render correctly. The trailing semicolon is
// optional so hand-typed entities like &amp or &#x274C also survive.
function esc(s) {
  // Match existing entities first so they pass through untouched, then the
  // individual escapable characters.
  return String(s).replace(
    /&(?:#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});?|[&<>"]/g,
    function (m) {
      if (m.charAt(0) === "&" && m.length > 1) return m;
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m];
    },
  );
}

// Render a plain-text description into formatted HTML: newlines become <br>,
// **bold** becomes <strong>, and *italic* / _italic_ becomes <em>. The input
// is escaped first so any real HTML is shown as text, never interpreted.
function formatDescription(s) {
  let text = esc(s);
  // Bold must be processed before italic so **word** does not split into
  // two stray * characters.
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^_])_([^_]+)_(?!_)/g, "$1<em>$2</em>");
  text = text.replace(/\r?\n/g, "<br>");
  return text;
}

// The custom &support=<html> override is injected verbatim, so a multi-line
// <p class="support-desc"> (or any paragraph) keeps its literal newlines and
// renders on one line. Convert bare newlines inside .support-desc elements to
// <br> so paragraph text wraps as the author intended. Child elements (e.g. a
// pre-existing <br>) are left untouched.
function convertDescNewlines(root) {
  if (!root) return;
  root.querySelectorAll(".support-desc").forEach(function (p) {
    p.childNodes.forEach(function (node) {
      if (node.nodeType === Node.TEXT_NODE && /\n/.test(node.nodeValue)) {
        var frag = document.createDocumentFragment();
        node.nodeValue.split(/\r?\n/).forEach(function (line, i) {
          if (i > 0) frag.appendChild(document.createElement("br"));
          frag.appendChild(document.createTextNode(line));
        });
        node.parentNode.replaceChild(frag, node);
      }
    });
  });
}

// Escapes a label for safe injection. For a caregiver link the URL is opened
// dynamically from settings (cfg.linkUrl), never hard-coded.

// Builds the markup for the support link. When `caregiver` is true the link
// also triggers the caregiver call (window.callCaregiver) alongside opening
// the configured URL; otherwise it is a plain link to the URL. The visible
// text comes from `linkText` (falling back to "Continue").
function supportLinkHtml(cfg) {
  const url = String((cfg && cfg.linkUrl) || "").trim();
  const label = String((cfg && cfg.linkText) || "").trim() || "Continue \u2192";
  const caregiver = !!(cfg && cfg.caregiver);
  if (!url) return "";
  if (caregiver) {
    return (
      '<a class="support-link" href="' +
      esc(url) +
      '" target="_blank" rel="noopener" data-caregiver-call="1">' +
      esc(label) +
      "</a>"
    );
  }
  return (
    '<a class="support-link" href="' +
    esc(url) +
    '" target="_blank" rel="noopener">' +
    esc(label) +
    "</a>"
  );
}

// Fallback card built from the ?handi-pack= URL itself, shown only when no
// support content is configured: the pack's own logo (image), name (title),
// description and homepage (link). Returns "" when there is no pack at all.
function packFallbackHtml() {
  let name = "";
  let description = "";
  let logo = "";
  let homepage = "";
  try {
    const qs = new URLSearchParams(window.location.search);
    name = qs.get("handi-pack") || "";
    description = qs.get("description") || "";
    logo = qs.get("logo") || "";
    homepage = qs.get("homepage") || "";
  } catch (e) {}
  if (!name) {
    // The import step may already have cleaned the URL — reload the pack
    // metadata from its namespaced storage in that case (these are per-pack
    // via handiNs now).
    try {
      name = window.handiNs.get("handiPackName") || name;
      description = window.handiNs.get("handiPackDescription") || description;
      logo = window.handiNs.get("handiPackLogo") || logo;
      homepage = window.handiNs.get("handiPackHomepage") || homepage;
    } catch (e) {}
  }
  name = String(name || "").trim();
  description = String(description || "").trim();
  logo = String(logo || "").trim();
  homepage = String(homepage || "").trim();
  // A bare "/" is an empty placeholder (e.g. `logo=/` or `homepage=/`) and
  // must not render as a stray slash or a dead link/img.
  if (logo === "/") logo = "";
  if (description === "/") description = "";
  if (homepage === "/") homepage = "";
  if (!name) return ""; // not a handi-pack — stay empty

  const parts = [];
  if (logo) {
    parts.push(
      '<img class="support-media" src="' +
        esc(logo) +
        '" alt="' +
        esc(name) +
        '" />',
    );
  }
  parts.push("<h3>" + esc(name) + "</h3>");
  if (description) {
    parts.push('<p class="support-desc">' + formatDescription(description) + "</p>");
  }
  if (homepage) {
    parts.push(supportLinkHtml({ linkUrl: homepage, linkText: "Visit Homepage \u2192", caregiver: false }));
  }
  return parts.join("\n");
}

export default async function initSupport(container) {
  const pinBtn = container.querySelector(".pin-btn");
  container.innerHTML = "";
  if (pinBtn) container.appendChild(pinBtn);

  const title = document.createElement("div");
  title.className = "panel-title";
  const name =
    window.LANG && window.LANG.modules && window.LANG.modules.support
      ? window.LANG.modules.support.name
      : "SUPPORT";
  title.innerHTML = '<i class="fa-solid fa-hand-holding-heart"></i> ' + name;
  container.appendChild(title);

  const content = document.createElement("div");
  content.className = "support-content";
  container.appendChild(content);

  const parentItem = container.closest(".dashboard-item");
  if (parentItem) parentItem.dataset.module = "support";

  const cfg = loadSettings().support || {};

  // Determine which bundled widget (if any) to render. Precedence:
  //   1. An explicit &support-widget= / &support=<name> setting (e.g. crypto, f1)
  //   2. A theme hint (&theme=crypto / &theme=f1)
  //   3. Nothing — no widget
  let widget = String(cfg.widget || "").toLowerCase();
  if (!widget) {
    try {
      widget = String(window.handiNs.get("handiTheme") || "").toLowerCase();
    } catch (e) {}
  }

  // Rendered into sibling elements under `container` so the
  // `content.innerHTML = …` reassignments below can't wipe them out. Each
  // widget keeps its own timers (torn down via its cleanup fn).
  function mountWidget(initFn) {
    const host = document.createElement("div");
    host.className = "support-widget";
    container.appendChild(host);
    initFn(host);
  }

  if (widget === "crypto") {
    // Crypto is a per-pack widget loaded dynamically by id (index.html
    // imports /custom/prebuilts/widgets/<id>.js and exposes its exports on
    // window.handiPackWidgets). Mount it when already available, otherwise
    // wait for the loader to signal it has arrived.
    function resolveCryptoInit() {
      return (
        window.handiPackWidgets && window.handiPackWidgets.initCryptoTracker
      );
    }
    if (resolveCryptoInit()) {
      mountWidget(resolveCryptoInit());
    } else {
      window.addEventListener("handiPackWidgetLoaded", function onLoad() {
        if (resolveCryptoInit()) {
          window.removeEventListener("handiPackWidgetLoaded", onLoad);
          mountWidget(resolveCryptoInit());
        }
      });
    }
  } else if (widget === "f1") mountWidget(initF1Countdown);

  const customHtml = (cfg.html || "").trim();

  // 1. A custom &support=<html> pack override wins.
  if (customHtml) {
    content.innerHTML = customHtml;
    convertDescNewlines(content);
    return;
  }

  // 2. Otherwise render the configured support resource (image/video,
  //    title, description, link) when present.
  const hasResource =
    cfg.imageUrl || cfg.imageTitle || cfg.description || cfg.linkUrl;
  if (hasResource) {
    const parts = [];
    if (cfg.imageUrl) {
      // Videos stay unlinked (their controls need clicks); images link to the
      // same destination as the Link URL configured in Settings.
      const media =
        cfg.mediaType === "video"
          ? '<video class="support-media" autoplay muted loop controls playsinline src="' +
            esc(cfg.imageUrl) +
            '"></video>'
          : '<img class="support-media" src="' +
            esc(cfg.imageUrl) +
            '" alt="' +
            esc(cfg.imageTitle || "") +
            '" />';
      if (cfg.mediaType !== "video" && cfg.linkUrl) {
        parts.push(
          '<a class="support-media-link" href="' +
          esc(cfg.linkUrl) +
          '" target="_blank" rel="noopener" aria-label="' +
          esc(cfg.imageTitle || "") +
          '"' +
          (cfg.caregiver ? ' data-caregiver-call="1"' : "") +
          ">" +
          media +
          "</a>"
        );
      } else {
        parts.push(media);
      }
    }
    if (cfg.imageTitle) parts.push("<h3>" + esc(cfg.imageTitle) + "</h3>");
    if (cfg.description) {
      parts.push('<p class="support-desc">' + formatDescription(cfg.description) + "</p>");
    }
    if (cfg.linkUrl) {
      parts.push(supportLinkHtml(cfg));
    }
    content.innerHTML = parts.join("\n");
    bindCaregiverLinks(content);
    return;
  }

  // 3. No support content configured — fall back to a card built from the
  //    ?handi-pack= URL itself (logo/title/description/homepage link), or stay
  //    empty when the visitor isn't on a pack.
  content.innerHTML = packFallbackHtml();
  bindCaregiverLinks(content);
}

// Attach click handlers for caregiver-call support links. window.callCaregiver
// is defined by footer-controls.js (homepage), so we look it up at click time.
// The target URL opens dynamically (the link's own href), not a hard-coded page.
function bindCaregiverLinks(content) {
  content.querySelectorAll('a[data-caregiver-call]').forEach((a) => {
    a.addEventListener("click", (e) => {
      if (!e.isTrusted) return;
      e.preventDefault();
      if (typeof window.callCaregiver === "function") {
        window.callCaregiver();
      }
      const url = a.getAttribute("href");
      if (url && url !== "#") window.open(url, "_blank", "noopener");
    });
  });
}
