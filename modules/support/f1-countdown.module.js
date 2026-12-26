/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// modules/support/f1-countdown.module.js
// A compact F1 "next race" countdown rendered inside the support element.
// Pulls the season schedule from the free jolpi.ca Ergast-compatible API (no
// key), finds the next race whose start is in the future, and ticks a live
// day/hour/minute/second countdown. Degrades gracefully: if the API is
// unreachable (offline / rate-limited / blocked by CSP) it shows a quiet error
// and stops, keeping any previously rendered race.

const SCHEDULE_URL = "https://api.jolpi.ca/ergast/f1/current.json";
const REFRESH_MS = 30 * 60 * 1000; // re-check schedule every 30 minutes

// Parse the Ergast "date" (YYYY-MM-DD) + "time" (HH:MM:SSZ, UTC) into a Date.
function raceStart(race) {
  if (!race || !race.date) return null;
  const datePart = String(race.date).trim();
  const timePart = String(race.time || "").trim();
  const iso = datePart + (timePart ? "T" + timePart : "T00:00:00Z");
  // If the time carries no zone, treat it as UTC (Ergast always sends Z / UTC).
  const withZone = /Z$/.test(iso) || /[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + "Z";
  const d = new Date(withZone);
  return isNaN(d.getTime()) ? null : d;
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

async function fetchSchedule() {
  const res = await fetch(SCHEDULE_URL, { cache: "no-store" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

// Return the next future race from the schedule, or null if none are upcoming.
function nextRace(races) {
  if (!Array.isArray(races) || races.length === 0) return null;
  const now = Date.now();
  let upcoming = null;
  for (const race of races) {
    const start = raceStart(race);
    if (start && start.getTime() > now) {
      if (!upcoming || start.getTime() < raceStart(upcoming).getTime()) {
        upcoming = race;
      }
    }
  }
  return upcoming;
}

function pad(n) {
  return String(n).padStart(2, "0");
}

// Format a time delta (ms) into "12d 04:05:06" (drops days when zero).
function fmtDelta(ms) {
  if (ms <= 0 || !isFinite(ms)) return "00:00:00";
  let s = Math.floor(ms / 1000);
  const days = Math.floor(s / 86400);
  s -= days * 86400;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const clock = pad(h) + ":" + pad(m) + ":" + pad(sec);
  return days > 0 ? days + "d " + clock : clock;
}

// Local race start, rendered in the viewer's own timezone.
function fmtLocalStart(race) {
  const start = raceStart(race);
  if (!start) return "";
  try {
    return start.toLocaleString([], {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch (e) {
    return start.toLocaleString();
  }
}

function locationLabel(race) {
  const c = race && race.Circuit;
  if (!c) return "";
  const loc = c.Location || {};
  const bits = [loc.locality, loc.country].filter(Boolean);
  return bits.join(", ") || c.circuitName || "";
}

// Render the countdown widget into a container. Returns a cleanup fn that
// clears the tick + schedule timers.
export function initF1Countdown(container) {
  if (!container) return function () {};

  const wrap = document.createElement("div");
  wrap.className = "f1-countdown";

  const head = document.createElement("div");
  head.className = "f1-countdown-head";
  head.innerHTML =
    '<span class="f1-countdown-title"><i class="fa-solid fa-flag-checkered"></i> Next F1 Race</span>' +
    '<span class="f1-countdown-meta">Formula 1</span>';
  wrap.appendChild(head);

  const body = document.createElement("div");
  body.className = "f1-countdown-body";
  wrap.appendChild(body);

  const status = document.createElement("div");
  status.className = "f1-countdown-status";
  wrap.appendChild(status);

  container.appendChild(wrap);

  let race = null; // current upcoming race (kept across failed refreshes)
  let tickId = null;
  let refreshId = null;
  let raceMs = 0;

  // Render current race + a one-shot tick; repeats via setInterval.
  function render() {
    if (!race) {
      body.innerHTML = "";
      return;
    }
    const delta = raceMs - Date.now();
    const countdown = fmtDelta(delta);
    const local = fmtLocalStart(race);
    const loc = locationLabel(race);
    const round = race.round ? "Round " + escapeHtml(String(race.round)) : "";
    const raceName = escapeHtml(race.raceName || "Grand Prix");

    const cells =
      '<div class="f1-countdown-clock">' + escapeHtml(countdown) + "</div>";

    const metaBits = [];
    if (round) metaBits.push(escapeHtml(round));
    if (loc) metaBits.push(escapeHtml(loc));
    if (local) metaBits.push(escapeHtml(local));
    const meta =
      metaBits.length > 0
        ? '<div class="f1-countdown-sub">' + metaBits.join(" · ") + "</div>"
        : "";

    body.innerHTML = cells + '<div class="f1-countdown-name">' + raceName + "</div>" + meta;
  }

  function startTicking() {
    if (tickId) clearInterval(tickId);
    tickId = setInterval(render, 1000);
  }

  async function refresh(silent) {
    if (!silent) {
      status.className = "f1-countdown-status";
      status.textContent = "Loading schedule…";
    }
    try {
      const data = await fetchSchedule();
      const races = data && data.MRData && data.MRData.RaceTable && data.MRData.RaceTable.Races;
      const next = nextRace(races);
      if (!next) {
        race = null;
        raceMs = 0;
        body.innerHTML =
          '<div class="f1-countdown-empty">No upcoming race scheduled.</div>';
        status.className = "f1-countdown-status f1-countdown-ok";
        status.textContent = "";
        return;
      }
      race = next;
      raceMs = raceStart(next).getTime();
      render();
      startTicking();
      status.className = "f1-countdown-status f1-countdown-ok";
      status.textContent = "";
    } catch (err) {
      // Keep any previously rendered race; only surface an error if we have
      // nothing to show.
      if (!race) {
        body.innerHTML =
          '<div class="f1-countdown-empty">Couldn\'t load the race schedule.</div>';
      }
      status.className = "f1-countdown-status f1-countdown-err";
      status.textContent = "Schedule unavailable (offline or rate limited).";
    }
  }

  refresh(false);
  refreshId = setInterval(function () { refresh(true); }, REFRESH_MS);

  return function cleanup() {
    if (tickId) clearInterval(tickId);
    if (refreshId) clearInterval(refreshId);
    tickId = null;
    refreshId = null;
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
  };
}
