/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// modules/events/events.module.js
// EVENTS — "What's on" near an approximate location. The dashboard tile shows
// one event at a time (image, date/venue/price, linked title, description)
// with left/right arrows, exactly like the News carousel so it stays familiar
// for elderly users. Settings holds the free-text location + event type.
import { loadSettings } from "../../js/core/settings.js";

const REFRESH_MINUTES = 30;

// Event type keys shown by the Settings dropdown -> human label used in the
// dashboard source bar. Keep in sync with the option values in settings.html
// and the slug map in server.js.
const TYPE_LABELS = {
  "": "All types",
  music: "Festivals & live music",
  arts: "Arts & theatre",
  film: "Film & media",
  food: "Food & drink",
  community: "Community & culture",
  family: "Family & education",
  sports: "Sports & fitness",
  seasonal: "Seasonal & holiday",
  charity: "Charity & causes",
  travel: "Travel & outdoor",
};

// "music,food" -> "Festivals & live music + Food & drink" (source bar).
function typeLabel(type) {
  return String(type || "")
    .split(",")
    .map(function (k) {
      k = (k || "").trim();
      return TYPE_LABELS[k] || k;
    })
    .filter(Boolean)
    .join(" + ");
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str).replace(/[&<>"']/g, function (m) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m];
  });
}

// "2026-09-07" -> "7 Sep 2026"
function prettyDateOnly(iso) {
  if (!iso) return "";
  var d = new Date(iso.length <= 10 ? iso + "T00:00:00" : iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IE", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// Date key (YYYY-MM-DD) of an instant expressed in a given timezone.
function dateKey(utcIso, tz) {
  var d = new Date(utcIso);
  if (isNaN(d.getTime())) return "";
  try {
    return d.toLocaleDateString("en-CA", { timeZone: tz || "Europe/Dublin" });
  } catch (e) {
    return d.toISOString().slice(0, 10);
  }
}

// Human "when" string for an event. Prefers the enriched UTC start (exact time
// in the venue timezone); falls back to the browse-list date when there was no
// API enrichment.
function prettyWhen(ev) {
  var utc = ev.start && ev.start.utc;
  var tz = (ev.start && ev.start.timezone) || "Europe/Dublin";
  var endUtc = ev.end && ev.end.utc;
  if (utc) {
    var d = new Date(utc);
    if (!isNaN(d.getTime())) {
      var startKey = dateKey(utc, tz);
      var endKey = endUtc ? dateKey(endUtc, tz) : startKey;
      if (endKey && endKey !== startKey) {
        return (
          prettyDateOnly(startKey) + " – " + prettyDateOnly(endKey)
        );
      }
      try {
        return d.toLocaleString("en-IE", {
          timeZone: tz,
          weekday: "short",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        });
      } catch (e) {
        return prettyDateOnly(startKey);
      }
    }
  }
  var local = ev.start && ev.start.local;
  if (local) {
    if (endUtc && endUtc !== local) {
      return prettyDateOnly(local) + " – " + prettyDateOnly(endUtc);
    }
    return prettyDateOnly(local);
  }
  return "";
}

function venueLabel(ev) {
  var parts = [];
  if (ev.venueName) parts.push(ev.venueName);
  if (ev.venueCity && ev.venueCity !== ev.venueName) parts.push(ev.venueCity);
  return parts.join(", ");
}

export default async function initEvents(container) {
  const t =
    window.t ||
    function (k, e) {
      return e || k;
    };

  const pinBtn = container.querySelector(".pin-btn");
  container.innerHTML = "";
  if (pinBtn) container.prepend(pinBtn);

  const title = document.createElement("div");
  title.className = "panel-title";
  var modName =
    window.LANG && window.LANG.modules && window.LANG.modules.events
      ? window.LANG.modules.events.name
      : "Events";
  title.innerHTML = '<i class="fa-solid fa-calendar-days"></i> ' + modName;
  container.appendChild(title);

  const content = document.createElement("div");
  content.className = "events-content";
  container.appendChild(content);

  const parentItem = container.closest(".dashboard-item");
  if (parentItem) parentItem.dataset.module = "events";

  let location = "";
  let type = "";
  let distance = "";
  try {
    const s = loadSettings();
    location = String((s.events && s.events.location) || "").trim();
    type = String((s.events && s.events.type) || "").trim();
    distance = String((s.events && s.events.distance) || "").trim();
  } catch (e) {}

  let refreshIntervalId = null;

  function showEmpty(icon, message) {
    content.innerHTML =
      '<div class="module-empty"><i class="' +
      icon +
      '"></i><p>' +
      escapeHtml(message) +
      "</p></div>";
  }

  if (!location) {
    content.innerHTML =
      '<div class="module-empty">' +
      '<i class="fa-solid fa-calendar-days"></i><p>' +
      escapeHtml(
        t(
          "d_eventsConfigure",
          "Set your approximate location in Settings to see events near you.",
        ),
      ) +
      "</p>" +
      '<button id="eventsSettingsBtn" class="settings-link-btn">' +
      '<i class="fa-solid fa-gear"></i> ' +
      escapeHtml(t("d_eventsOpenSettings", "Open Settings")) +
      "</button></div>";
    const settingsBtn = content.querySelector("#eventsSettingsBtn");
    if (settingsBtn)
      settingsBtn.onclick = function () {
        goSettings("events");
      };
    return function () {};
  }

  async function fetchEvents() {
    try {
      content.innerHTML =
        '<div class="news-loading"><i class="fa-solid fa-spinner fa-spin"></i> ' +
        escapeHtml(t("d_loading", "Loading...")) +
        "</div>";
      const resp = await fetch(
        "/api/events?location=" +
          encodeURIComponent(location) +
          "&type=" +
          encodeURIComponent(type) +
          "&distance=" +
          encodeURIComponent(distance) +
          "&limit=30",
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (data && data.error === "not_configured") {
          showEmpty(
            "fa-solid fa-triangle-exclamation",
            t("d_eventsNoKey", "Events are not set up on this site yet."),
          );
          return;
        }
        throw new Error("HTTP " + resp.status);
      }
      const events = Array.isArray(data.events) ? data.events : [];
      renderEvents(events);
      window.logEvent(2, "events_load", {
        location: location,
        type: type,
        count: events.length,
      });
    } catch (err) {
      console.error("Events fetch error:", err);
      window.logEvent(1, "events_error", {
        location: location,
        type: type,
        error: err.message,
      });
      showEmpty(
        "fa-solid fa-triangle-exclamation",
        t("d_error", "Could not load events. Try again in a moment."),
      );
    }
  }

  function renderEvents(events) {
    if (!events.length) {
      showEmpty(
        "fa-solid fa-calendar-xmark",
        t("d_eventsEmpty", "No events found near you just yet."),
      );
      return;
    }
    content.innerHTML = "";

    // Source bar: location · type + change button (Mastodon/News style).
    const sourceBar = document.createElement("div");
    sourceBar.style.cssText =
      "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;";
    sourceBar.innerHTML =
      "<small style=\"opacity:0.7;\">" +
      escapeHtml(location) +
      (type ? " · " + escapeHtml(typeLabel(type)) : "") +
      (distance ? " · within " + escapeHtml(distance) + " km" : "") +
      "</small>" +
      '<button id="eventsChange" style="background:none;border:none;cursor:pointer;font-size:0.85rem;opacity:0.6;color:inherit;" title="' +
      escapeHtml(t("d_changeSource", "Change location or type")) +
      '"><i class="fa-solid fa-gear"></i> ' +
      escapeHtml(t("d_changeSource", "Settings")) +
      "</button>";
    const changeBtn = sourceBar.querySelector("#eventsChange");
    if (changeBtn)
      changeBtn.onclick = function () {
        goSettings("events");
      };
    content.appendChild(sourceBar);

    // Carousel: single event at a time with ‹ › arrows + position counter.
    let currentIndex = 0;

    const carousel = document.createElement("div");
    carousel.style.cssText =
      "display:flex;align-items:center;gap:8px;width:100%;position:relative;";

    const leftBtn = document.createElement("button");
    leftBtn.className = "news-carousel-btn";
    leftBtn.textContent = "‹";
    leftBtn.style.cssText =
      "flex-shrink:0;width:40px;height:40px;border-radius:50%;border:1px solid #cbd5e1;" +
      "background:#fff;cursor:pointer;font-size:1.4rem;line-height:1;color:#334155;";
    leftBtn.setAttribute("aria-label", t("d_scrollLeft", "Previous event"));

    const view = document.createElement("div");
    view.className = "news-post-view";
    view.style.cssText = "flex:1;min-width:0;margin:0 46px;";

    const rightBtn = document.createElement("button");
    rightBtn.className = "news-carousel-btn";
    rightBtn.textContent = "›";
    rightBtn.style.cssText = leftBtn.style.cssText;
    rightBtn.setAttribute("aria-label", t("d_scrollRight", "Next event"));

    carousel.appendChild(leftBtn);
    carousel.appendChild(view);
    carousel.appendChild(rightBtn);
    content.appendChild(carousel);

    // Scroll/progress bar at the bottom: click or drag to seek to an event.
    const progressBar = document.createElement("div");
    progressBar.className = "events-scrollbar";
    progressBar.style.cssText =
      "position:relative;height:6px;border-radius:999px;background:color-mix(in srgb, var(--topbar-accent, #0047cc) 12%, transparent);" +
      "margin:10px 0 0;cursor:pointer;flex-shrink:0;";
    const progressFill = document.createElement("div");
    progressFill.style.cssText =
      "position:absolute;left:0;top:0;bottom:0;width:0;border-radius:999px;" +
      "background:var(--topbar-accent, #0047cc);transition:width .15s ease;";
    progressBar.appendChild(progressFill);
    content.appendChild(progressBar);

    function updateProgress() {
      const total = events.length;
      const pct = total > 1 ? (currentIndex / (total - 1)) * 100 : 100;
      progressFill.style.width = pct + "%";
    }

    function seekTo(index) {
      if (events.length < 2) return;
      currentIndex = index;
      renderOne();
      updateProgress();
    }

    progressBar.addEventListener("click", function (e) {
      const rect = progressBar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      seekTo(Math.round(ratio * (events.length - 1)));
      if (window.refreshDashboardLayout) window.refreshDashboardLayout();
    });

    (function addDrag() {
      let dragging = false;
      function scrub(e) {
        const rect = progressBar.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        seekTo(Math.round(ratio * (events.length - 1)));
      }
      progressBar.addEventListener("pointerdown", function (e) {
        if (e.pointerType === "mouse") { dragging = true; progressBar.setPointerCapture(e.pointerId); }
      });
      progressBar.addEventListener("pointermove", function (e) {
        if (dragging) scrub(e);
      });
      progressBar.addEventListener("pointerup", function (e) {
        if (dragging) { dragging = false; scrub(e); if (window.refreshDashboardLayout) window.refreshDashboardLayout(); }
      });
    })();

    function renderOne() {
      const ev = events[currentIndex];
      if (!ev) {
        view.innerHTML = "";
        return;
      }
      const when = prettyWhen(ev);
      const where = venueLabel(ev);
      const price = ev.price || "";
      const metaBits = [];
      if (when) metaBits.push('<span style="white-space:nowrap;">' + escapeHtml(when) + "</span>");
      if (where) metaBits.push("<span>" + escapeHtml(where) + "</span>");
      const meta =
        metaBits.length > 0
          ? '<div style="display:flex;justify-content:center;flex-wrap:wrap;gap:6px 14px;font-size:0.9rem;opacity:0.9;">' +
            metaBits.join("") +
            "</div>"
          : "";
      const priceBadge = price
        ? '<span style="display:inline-block;margin:0 auto;padding:4px 14px;border-radius:999px;font-weight:700;font-size:0.95rem;color:#fff;background:color-mix(in srgb, var(--topbar-accent, #0047cc) 85%, #000);">' +
          escapeHtml(price) +
          "</span>"
        : "";
      const desc = String(ev.description || "")
        .replace(/\s+/g, " ")
        .trim();
      const descText = desc.length > 320 ? desc.slice(0, 320).replace(/\s+\S*$/, "") + "…" : desc;
      const imgHtml = ev.image
        ? `<img class="news-image" src="${escapeHtml(ev.image)}" alt="" loading="lazy" style="width:100%;height:var(--media-height);object-fit:contain;border-radius:8px;display:block;cursor:pointer;" onerror="this.onerror=null;this.style.display='none';">`
        : `<div class="news-image" style="width:100%;height:var(--media-height);border-radius:8px;background-color:color-mix(in srgb, var(--topbar-accent, #0047cc) 8%, transparent);cursor:pointer;"></div>`;
      view.innerHTML = `
        <div class="news-article" style="margin-bottom:0;padding:16px;border-radius:12px;display:flex;flex-direction:column;gap:12px;text-align:center;">
          ${imgHtml}
          ${meta}
          ${priceBadge}
          <h3 style="margin:0;line-height:1.25;font-size:var(--font-size);"><a href="${escapeHtml(ev.url || "#")}" target="_blank" rel="noopener noreferrer">${escapeHtml(ev.name || "")}</a></h3>
          ${descText ? '<p style="margin:0;line-height:1.35;font-size:var(--font-size);">' + escapeHtml(descText) + "</p>" : ""}
          <div style="font-size:0.85rem;opacity:0.65;">${(currentIndex + 1)} / ${events.length}</div>
        </div>
      `;
    }

    function go(dir) {
      currentIndex =
        (currentIndex + dir + events.length) % events.length;
      renderOne();
      updateProgress();
      if (window.refreshDashboardLayout) window.refreshDashboardLayout();
    }

    leftBtn.addEventListener("click", function () {
      go(-1);
    });
    rightBtn.addEventListener("click", function () {
      go(1);
    });

    // Click the event image to advance to the next event.
    view.addEventListener("click", function (e) {
      if (e.target.closest(".news-image")) {
        go(1);
      }
    });

    // Swipe left/right to page through events (touch + mouse drag).
    (function addSwipe() {
      var startX = null;
      var startY = null;
      view.addEventListener("touchstart", function (e) {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      }, { passive: true });
      view.addEventListener("touchend", function (e) {
        if (startX === null) return;
        var dx = e.changedTouches[0].clientX - startX;
        var dy = e.changedTouches[0].clientY - startY;
        startX = startY = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
          go(dx < 0 ? 1 : -1);
        }
      });
      view.addEventListener("pointerdown", function (e) {
        if (e.pointerType === "mouse") {
          startX = e.clientX;
          startY = e.clientY;
        }
      });
      view.addEventListener("pointerup", function (e) {
        if (startX === null || e.pointerType !== "mouse") return;
        var dx = e.clientX - startX;
        var dy = e.clientY - startY;
        startX = startY = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
          go(dx < 0 ? 1 : -1);
        }
      });
    })();

    renderOne();
    updateProgress();
    if (window.refreshDashboardLayout) window.refreshDashboardLayout();
  }

  function startRefresh() {
    if (refreshIntervalId) clearInterval(refreshIntervalId);
    fetchEvents();
    refreshIntervalId = setInterval(fetchEvents, REFRESH_MINUTES * 60 * 1000);
  }

  startRefresh();

  return function () {
    if (refreshIntervalId) clearInterval(refreshIntervalId);
  };
}
