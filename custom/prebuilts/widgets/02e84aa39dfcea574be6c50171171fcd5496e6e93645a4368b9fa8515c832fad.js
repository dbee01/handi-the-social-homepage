/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// custom/prebuilts/widgets/<id>.js
// A compact, self-contained crypto market tracker rendered inside the support
// element. Pulls live prices from CoinGecko's free public API (no key), shows
// the top currencies by market cap with 24h change, and refreshes on an
// interval. It degrades gracefully: if the API is unreachable (offline, rate
// limited, blocked by CSP) it keeps the last snapshot and shows a quiet error.
//
// Loaded dynamically by id (see index.html) for the "Crypto"/"Bitcoin"
// prebuilt handi-page, mirroring how css/<id>.css and messages/<id>.json are
// pulled in per-pack.

const API_URL =
  "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=20&page=1&sparkline=false";

const REFRESH_MS = 60 * 1000; // 1 minute

// Coin thumbnails (SVG data URIs) so no external assets are needed.
const COIN_ICONS = {
  btc: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23f7931a'/%3E%3Cpath d='M21.8 13.5c.3-2.1-1.3-3.2-3.5-4l.7-2.9-1.7-.4-.7 2.8c-.5-.1-.9-.2-1.4-.3l.7-2.9-1.7-.4-.7 2.9c-.4-.1-.8-.2-1.2-.3l-2.4-.6-.5 1.9s1.3.3 1.3.3c.7.2.8.6.8 1l-.8 3.3c.1 0 .1.1.2.1l-.2-.1-1.2 4.6c-.1.3-.3.6-.8.5 0 0-1.3-.3-1.3-.3l-.9 2 2.3.6c.4.1.8.2 1.2.3l-.7 2.9 1.7.4.7-2.9c.5.1.9.3 1.3.3l-.7 2.9 1.7.4.7-2.9c3-.6 5.3-1.1 5.5-4.2.1-1.9-.9-3-1.9-3.7 1.3-.6 2.3-1.6 2.3-3.2zm-4.7 6.6c-.6 2.3-4.4 1-5.6.7l1-4c1.2.3 5.1.9 4.6 3.3zm.6-5.9c-.5 2.1-3.7 1-4.7.8l.9-3.6c1 .3 4.3.7 3.8 2.8z' fill='%23fff'/%3E%3C/svg%3E",
  eth: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%236277ee'/%3E%3Cpath d='M16 5l6 11-6 3.5L10 16l6-11zm0 15.5l6-3.5-6 8.5-6-8.5 6 3.5z' fill='%23fff'/%3E%3C/svg%3E",
  usdt: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%2326a17b'/%3E%3Cpath d='M18 6h-4v5.3c-2.7.2-5 .9-5 2.7s2.3 2.5 5 2.7v6.3c-2-.1-3.7-.8-3.7-2.4H8c0 2.6 2.9 3.9 6 4.1V27h4v-2.3c2.8-.2 5.1-1 5.1-2.8s-2.3-2.5-5.1-2.7v-6.3c1.9.1 3.5.7 3.5 2.2h2.3c0-2.4-2.8-3.7-5.8-3.9V6h-4z' fill='%23fff'/%3E%3C/svg%3E",
  bnb: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23f3ba2f'/%3E%3Cpath d='M16 6l2.5 2.5-2.5 2.5-2.5-2.5L16 6zm-6.2 6.2L12.3 14.7 16 11l3.7 3.7 2.5-2.5L16 6l-6.2 6.2zm12.4 0L19.7 14.7 16 11l-3.7 3.7-2.5-2.5L16 6l6.2 6.2zM16 15.2l2.5 2.5-2.5 2.5-2.5-2.5 2.5-2.5zm-6.2 3.7l2.5 2.5-2.5 2.5-2.5-2.5 2.5-2.5zm12.4 0l2.5 2.5-2.5 2.5-2.5-2.5 2.5-2.5zM11.2 20.6l2.5 2.5-2.5 2.5-2.5-2.5 2.5-2.5zm9.6 0l2.5 2.5-2.5 2.5-2.5-2.5 2.5-2.5zM16 14.8l6.2 6.2-2.5 2.5L13.5 17.3 16 14.8z' fill='%23fff'/%3E%3C/svg%3E",
};

function fallbackIcon(symbol) {
  return (
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#64748b"/><text x="16" y="21" font-size="14" fill="#fff" text-anchor="middle" font-family="sans-serif" font-weight="bold">' +
        (symbol || "?").slice(0, 1).toUpperCase() +
        "</text></svg>",
    )
  );
}

function iconFor(coin) {
  const id = String(coin.id || "").toLowerCase();
  const sym = String(coin.symbol || "").toLowerCase();
  if (COIN_ICONS[id]) return COIN_ICONS[id];
  if (COIN_ICONS[sym]) return COIN_ICONS[sym];
  return fallbackIcon(sym);
}

function fmtUsd(n) {
  const v = Number(n);
  if (!isFinite(v)) return "—";
  if (v >= 1000) return "$" + v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (v >= 1) return "$" + v.toFixed(2);
  return "$" + v.toFixed(4);
}

function fmtChange(pct) {
  const v = Number(pct);
  if (!isFinite(v)) return { text: "—", cls: "crypto-flat" };
  const cls = v >= 0 ? "crypto-up" : "crypto-down";
  return { text: (v >= 0 ? "+" : "") + v.toFixed(2) + "%", cls };
}

async function fetchPrices() {
  const res = await fetch(API_URL, { cache: "no-store" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

function renderRow(coin) {
  const change = fmtChange(coin.price_change_percentage_24h);
  return (
    '<div class="crypto-row">' +
    '<img class="crypto-icon" src="' + iconFor(coin) + '" alt="" aria-hidden="true" />' +
    '<div class="crypto-name">' +
    '<span class="crypto-symbol">' + escapeHtml(coin.symbol || "").toUpperCase() + "</span>" +
    '<span class="crypto-full">' + escapeHtml(coin.name || "") + "</span>" +
    "</div>" +
    '<div class="crypto-price">' + fmtUsd(coin.current_price) + "</div>" +
    '<div class="crypto-change ' + change.cls + '">' + change.text + "</div>" +
    "</div>"
  );
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

// Render the tracker into a container. Returns a cleanup fn that clears the
// refresh timer (so a re-init or teardown doesn't leak intervals).
export function initCryptoTracker(container) {
  if (!container) return function () {};

  const wrap = document.createElement("div");
  wrap.className = "crypto-tracker";

  const header = document.createElement("div");
  header.className = "crypto-tracker-head";
  header.innerHTML =
    '<span class="crypto-tracker-title"><i class="fa-solid fa-chart-line"></i> Crypto Markets</span>' +
    '<span class="crypto-tracker-meta">Top 20 · USD</span>';
  wrap.appendChild(header);

  const list = document.createElement("div");
  list.className = "crypto-list";
  wrap.appendChild(list);

  const status = document.createElement("div");
  status.className = "crypto-status";
  wrap.appendChild(status);

  container.appendChild(wrap);

  let timerId = null;

  async function refresh(silent) {
    if (!silent) {
      status.className = "crypto-status";
      status.textContent = "Loading markets…";
    }
    try {
      const coins = await fetchPrices();
      if (!Array.isArray(coins) || coins.length === 0) throw new Error("empty");
      list.innerHTML = coins.map(renderRow).join("");
      status.className = "crypto-status crypto-ok";
      status.textContent = "Updated " + new Date().toLocaleTimeString();
    } catch (err) {
      // Keep the previous snapshot if we have one; only surface a message the
      // first time or when the list is empty.
      status.className = "crypto-status crypto-err";
      status.textContent = "Couldn't load markets (offline or rate limited).";
    }
  }

  refresh(false);
  timerId = setInterval(function () { refresh(true); }, REFRESH_MS);

  return function cleanup() {
    if (timerId) clearInterval(timerId);
    timerId = null;
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
  };
}
