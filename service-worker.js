const CACHE = "ple-v50";

// Manual bump per deploy (you deploy from your working copy, not git). Always
// raise CACHE before deploying so browsers pick up a changed service worker.
// No update throttle: a fresh deploy should reach every browser immediately,
// not up to a day later. `scheduleUpdateCheck` therefore always calls update().
//
// v50 fix: Chrome issues some re-fetches (manifest reload, session/bfcache
// restore) with cache mode "only-if-cached". That mode is inherited by
// `fetch(e.request)` inside the SW, which makes the fetch fail with
// `net::ERR_CACHE_MISS` because the URL is not in the *HTTP* cache (Cache
// Storage is a different store). Every SW-initiated fetch below now passes
// `{ cache: "default" }` to override the inherited mode. The manifest branch
// also fetches by URL string and caches under the URL string, so a
// request-object mismatch can't cause a cache miss on lookup.

// NOTE: cache.addAll() is all-or-nothing — every path below MUST exist on the
// server or the whole precache silently fails (only a warning is logged).
const PRECACHE = [
  "/",
  "/index.html",
  "/settings.html",
  "/selector.html",
  "/app.js",
  "/custom/prebuilts/css/layout.css",
  "/custom/prebuilts/css/theme.css",
  "/custom/prebuilts/css/elderly.css",
  "/custom/prebuilts/css/main.css",
  "/custom/prebuilts/css/settings.css",
  "/custom/prebuilts/css/site-pack.css",
  "/custom/prebuilts/css/webrtc-widget.css",
  "/css/vendor/fa-7.2.0/css/all.min.css",
  "/js/core/module-registry.js",
  "/js/core/log.js",
  "/js/core/load.js",
  "/js/core/module-buttons.js",
  "/js/core/settings.js",
  "/js/core/handi-pack.js",
  "/js/core/storage.js",
  "/js/core/layout.js",
  "/js/core/footer-controls.js",
  "/js/core/weather.js",
  "/js/core/message.js",
  "/js/core/admin-check.js",
  "/js/core/main-integration.js",
  "/js/core/theme-switcher.js",
  "/js/vendor/packery.pkgd.min.js",
  "/js/vendor/Sortable.min.js",
  "/js/vendor/rrule.min.js",
  "/js/vendor/matrix-js-sdk.bundle.js",
  "/images/favicon.png",
  "/images/favicon.ico",
  "/images/favicon-32.png",
  "/images/noimage.svg",
  "/images/dashboard.jpg",
  "/images/screenshot-wide.jpg",
  "/manifest.json",
  // Gaeilge pack assets — cached so an installed Gaeilge app works offline.
  "/manifests/gaeilge.manifest.json",
  "/images/icons/gaeilge/gaeilge-32x32.png",
  "/images/icons/gaeilge/gaeilge-72x72.png",
  "/images/icons/gaeilge/gaeilge-96x96.png",
  "/images/icons/gaeilge/gaeilge-180x180.png",
  "/images/icons/gaeilge/gaeilge-192x192.png",
  "/images/icons/gaeilge/gaeilge-384x384.png",
  "/images/icons/gaeilge/gaeilge-512x512.png",
  // Cork pack assets — cached so an installed Cork app works offline.
  "/manifests/cork.manifest.json",
  "/images/icons/cork/cork-32x32.png",
  "/images/icons/cork/cork-72x72.png",
  "/images/icons/cork/cork-96x96.png",
  "/images/icons/cork/cork-180x180.png",
  "/images/icons/cork/cork-192x192.png",
  "/images/icons/cork/cork-384x384.png",
  "/images/icons/cork/cork-512x512.png",
  "/images/icons/cork/cork-maskable-192x192.png",
  "/images/icons/cork/cork-maskable-512x512.png",
  "/images/icons/cork/cork-letters-512x512.png",
  "/images/icons/cork/handi-cork-ss.png",
];

// Brand used for notifications until the page tells us which brand is active.
// Pages post {type:"set-brand", icon, badge} after load.
const DEFAULT_BRAND = {
  icon: "/images/favicon.png",
  badge: "/images/favicon.png",
};

async function readBrand() {
  try {
    const resp = await caches.match("/__handi-brand__");
    if (!resp) return DEFAULT_BRAND;
    const data = await resp.json();
    return {
      icon: data.icon || DEFAULT_BRAND.icon,
      badge: data.badge || DEFAULT_BRAND.badge,
    };
  } catch (_) {
    return DEFAULT_BRAND;
  }
}

function storeBrand(icon, badge) {
  const clean = (u) =>
    typeof u === "string" &&
    (u.indexOf("/") === 0 || /^https?:\/\//i.test(u))
      ? u
      : DEFAULT_BRAND.icon;
  return caches.open(CACHE).then((cache) =>
    cache.put(
      "/__handi-brand__",
      new Response(
        JSON.stringify({ icon: clean(icon), badge: clean(badge) }),
        { headers: { "Content-Type": "application/json" } },
      ),
    ),
  );
}

// -----------------------------------------------------------------------------
// Offline API queue (one-shot Background Sync). Failed /api/* requests are
// stored (bounded) and replayed when connectivity returns.
// -----------------------------------------------------------------------------
const API_QUEUE_KEY = "/__api-queue__";
const API_QUEUE_MAX = 50;
const SKIP_HEADERS = [
  "content-length",
  "host",
  "connection",
  "accept-encoding",
  "cookie",
  "cookie2",
  "referer",
  "user-agent",
];

async function readApiQueue() {
  try {
    const cache = await caches.open(CACHE);
    const resp = await cache.match(API_QUEUE_KEY);
    if (!resp) return [];
    const list = await resp.json();
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
}

async function writeApiQueue(list) {
  const cache = await caches.open(CACHE);
  await cache.put(
    API_QUEUE_KEY,
    new Response(JSON.stringify(list), {
      headers: { "Content-Type": "application/json" },
    }),
  );
}

function serialisableHeaders(headers) {
  const out = {};
  headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (SKIP_HEADERS.indexOf(k) === -1) out[key] = value;
  });
  return out;
}

async function enqueueApiRequest(request) {
  const list = await readApiQueue();
  const entry = {
    method: request.method,
    url: request.url,
    headers: serialisableHeaders(request.headers),
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    try {
      entry.body = await request.clone().text();
    } catch (_) {
      entry.body = undefined;
    }
  }
  list.push(entry);
  if (list.length > API_QUEUE_MAX) {
    list.splice(0, list.length - API_QUEUE_MAX);
  }
  await writeApiQueue(list);
  notifyQueueCount();
  try {
    await self.registration.sync.register("flush-queue");
  } catch (_) {
    /* unsupported / not allowed — the queue still persists */
  }
}

async function flushApiQueue() {
  const list = await readApiQueue();
  if (!list.length) return;
  const remaining = [];
  for (const entry of list) {
    const init = { method: entry.method, cache: "default" };
    if (entry.headers && Object.keys(entry.headers).length) {
      init.headers = entry.headers;
    }
    if (
      entry.body !== undefined &&
      entry.method !== "GET" &&
      entry.method !== "HEAD"
    ) {
      init.body = entry.body;
    }
    try {
      const resp = await fetch(entry.url, init);
      if (resp && resp.ok) continue;
      remaining.push(entry);
    } catch (_) {
      remaining.push(entry);
    }
  }
  await writeApiQueue(remaining);
  notifyQueueCount();
}

// Tell every open tab how many requests are still queued.
async function notifyQueueCount() {
  try {
    const list = await readApiQueue();
    const clients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    clients.forEach((c) =>
      c.postMessage({ type: "queue-count", count: list.length }),
    );
  } catch (_) {}
}

// Install — pre-cache all static assets
self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((cache) => {
      return cache.addAll(PRECACHE).catch((err) => {
        console.warn("[SW] Pre-cache failed for some assets:", err);
      });
    }),
  );
  self.skipWaiting();
});

// Activate — clean old caches and take control. A fresh deploy takes effect
// on the next navigation; open tabs are NOT auto-reloaded (that caused a
// visible page jump). `clients.claim()` makes the new worker control all
// currently-open tabs immediately so their *next* request uses fresh code.
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim())
      .then(() => notifyQueueCount()),
  );
});

// Fetch — HTML pages and code are network-first so fresh deploys reach
// online clients immediately; the cache only serves as an offline fallback.
// Everything else (images, fonts, manifest) is cache-first, then network.
//
// Pages are cached under their full request URL, so each handi-pack (which is
// a distinct ?handi-pack=...&id=... URL) is cached separately: an offline
// Gaeilge pack user still gets their Gaeilge page, not another pack's.
self.addEventListener("fetch", (e) => {
  // Skip non-GET requests and chrome-extension
  if (e.request.method !== "GET") return;
  if (e.request.url.startsWith("chrome-extension://")) return;

  // API calls — try the network; if it fails, queue the request so
  // Background Sync can replay it when connectivity returns.
  if (e.request.url.includes("/api/")) {
    e.respondWith(
      fetch(e.request, { cache: "default" })
        .then((response) => {
          // Success — opportunistically try to flush anything queued earlier.
          if (response && response.ok) flushApiQueue();
          return response;
        })
        .catch(() =>
          enqueueApiRequest(e.request).then(
            () =>
              new Response(JSON.stringify({ queued: true }), {
                status: 202,
                headers: { "Content-Type": "application/json" },
              }),
          ),
        ),
    );
    return;
  }

  // Skip WebRTC / Infobip calls
  if (e.request.url.includes("rtc.cdn.infobip.com")) return;

  const isCode =
    e.request.destination === "script" ||
    e.request.destination === "style" ||
    e.request.url.endsWith(".js") ||
    e.request.url.endsWith(".css");

  // Page loads (and anything the browser wants as HTML)
  const isPage =
    e.request.mode === "navigate" ||
    (e.request.headers.get("accept") || "").includes("text/html");

  if (isPage) {
    // Look for a newer service worker at most once per UPDATE_INTERVAL.
    scheduleUpdateCheck();
    // NOTE: navigate-mode requests cannot be passed to fetch() together with
    // an init object (the Request constructor rejects mode:"navigate"), so
    // fetch by URL string. The cache mode override is what fixes the
    // inherited only-if-cached (ERR_CACHE_MISS) case.
    e.respondWith(
      fetch(e.request.url, {
        cache: "default",
        credentials: "same-origin",
        redirect: "follow",
      })
        .then((response) => {
          if (!response || response.status !== 200) return response;
          const clone = response.clone();
          caches.open(CACHE).then((cache) => {
            cache.put(e.request.url, clone);
          });
          return response;
        })
        .catch(() =>
          offlinePage(e.request).then((cached) => {
            if (cached) return cached;
            // Truly first-ever visit with no network — minimal notice.
            return new Response(
              "<html><body style='display:flex;align-items:center;justify-content:center;height:100vh;font-family:sans-serif;font-size:1.25rem;color:#64748b;text-align:center;padding:0 16px;'>You're offline. Please reconnect and try again.</body></html>",
              { headers: { "Content-Type": "text/html; charset=utf-8" } },
            );
          }),
        ),
    );
    return;
  }

  if (isCode) {
    e.respondWith(
      fetch(e.request, { cache: "default" })
        .then((response) => {
          if (!response || response.status !== 200) return response;
          const clone = response.clone();
          caches.open(CACHE).then((cache) => {
            cache.put(e.request.url, clone);
          });
          return response;
        })
        .catch(() =>
          caches
            .match(e.request.url)
            .then((cached) => cached || new Response("", { status: 408 })),
        ),
    );
    return;
  }

  // Manifests must never be served from a stale cache: their content-type
  // (application/manifest+json) is what lets the browser install a PWA instead
  // of downloading the file. Serve them network-first with a cache fallback,
  // and only cache a successful manifest response.
  //
  // v50: fetch by URL string and cache under the URL string. Manifest reloads
  // arrive with cache:"only-if-cached", which the SW used to inherit; fetching
  // by URL with cache:"default" avoids that and the string-keyed cache is
  // immune to request-object mismatches on lookup.
  if (
    e.request.destination === "manifest" ||
    /\.manifest(\.json)?(\?|$)/.test(e.request.url)
  ) {
    e.respondWith(
      (async () => {
        try {
          const response = await fetch(e.request.url, {
            method: "GET",
            cache: "default",
            credentials: "same-origin",
            redirect: "follow",
          });
          if (response && response.status === 200) {
            const cache = await caches.open(CACHE);
            cache.put(e.request.url, response.clone()).catch(() => {});
          }
          return response;
        } catch (_) {
          const cached = await caches.match(e.request.url);
          return cached || new Response("", { status: 408 });
        }
      })(),
    );
    return;
  }

  // Images, fonts, etc. — cache-first, then network
  e.respondWith(
    caches.match(e.request.url).then((cached) => {
      if (cached) return cached;
      return fetch(e.request, { cache: "default" })
        .then((response) => {
          if (!response || response.status !== 200) return response;
          const clone = response.clone();
          caches.open(CACHE).then((cache) => {
            cache.put(e.request.url, clone);
          });
          return response;
        })
        .catch(() => new Response("", { status: 408 }));
    }),
  );
});

// Offline page strategy: exact URL first (keeps per-pack pages correct), then
// the last cached copy of the app itself (default "/" or "/index.html").
async function offlinePage(request) {
  const exact = await caches.match(request.url);
  if (exact) return exact;
  const home = (await caches.match("/")) || (await caches.match("/index.html"));
  return home || null;
}

// Check for a newer service worker (manual CACHE bumps = deploy). Runs on
// every page navigation so deploys roll out immediately rather than after
// the old 24-hour throttle delay.
function scheduleUpdateCheck() {
  self.registration.update().catch(() => {});
}

// Push notifications — wake up and show alert (uses the active brand icon)
self.addEventListener("push", (e) => {
  let data = { title: "Handi Homepage", body: "New notification" };
  try {
    if (e.data) data = e.data.json();
  } catch (_) {}

  e.waitUntil(
    readBrand().then((brand) =>
      self.registration.showNotification(data.title, {
        body: data.body,
        icon: brand.icon,
        badge: brand.badge,
        vibrate: [200, 100, 200],
        requireInteraction: true,
        data: { url: "/" },
      }),
    ),
  );
});

// Notification click — open the app
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: "window" }).then((clients) => {
      if (clients.length > 0) {
        clients[0].focus();
      } else {
        clients.openWindow(e.notification.data?.url || "/");
      }
    }),
  );
});

// Re-fetch and refresh every precached asset (network-first revalidation).
async function refreshPrecache() {
  try {
    const cache = await caches.open(CACHE);
    await Promise.all(
      PRECACHE.map(async (path) => {
        try {
          const resp = await fetch(path, { cache: "reload" });
          if (resp && resp.ok) await cache.put(path, resp);
        } catch (_) {
          /* offline / single asset failure — keep the old copy */
        }
      }),
    );
  } catch (_) {}
}

// Periodic maintenance: refresh the offline caches and look for a newer
// service worker. Runs silently in the background.
async function periodicMaintenance() {
  await refreshPrecache();
  try {
    await self.registration.update();
  } catch (_) {}
}

// Periodic Background Sync (installed Android PWAs only)
self.addEventListener("periodicsync", (e) => {
  if (e.tag === "content-update") {
    e.waitUntil(periodicMaintenance());
  }
});

// One-shot Background Sync — replay queued /api requests on connectivity.
self.addEventListener("sync", (e) => {
  if (e.tag === "flush-queue") {
    e.waitUntil(flushApiQueue());
  }
});

// If the browser reports connectivity, try flushing immediately.
self.addEventListener("online", () => {
  flushApiQueue();
});

// Listen for messages from the page
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "set-brand") {
    storeBrand(e.data.icon, e.data.badge);
    return;
  }
  if (e.data && e.data.type === "get-queue-count") {
    notifyQueueCount();
    return;
  }
  if (e.data === "check-update") scheduleUpdateCheck();
});
