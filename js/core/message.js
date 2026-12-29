/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// js/core/message.js
(function () {
  // Translation helper — falls back to the English string when a locale lacks
  // the key (window.t is provided by lang/loader.js).
  function tr(key, english) {
    var t = window.t || function (k, f) { return f || k; };
    return t(key, english);
  }

  // Detect browser type and platform.
  function getBrowserInfo() {
    const ua = navigator.userAgent;

    // Platform detection: Android vs iOS vs desktop.
    const isAndroid = ua.indexOf("Android") > -1;
    const isIOS = /\(iPad|iPhone|iPod/.test(ua);
    const isDesktop = !isAndroid && !isIOS;

    // Browser detection (order matters: Chromium-based browsers report
    // "Chrome" too, so test for them before falling through to Chrome).
    let browser = "unknown";
    if (ua.indexOf("Firefox") > -1) {
      browser = "Firefox";
    } else if (ua.indexOf("Edg") > -1) {
      browser = "Edge";
    } else if (ua.indexOf("OPR") > -1 || ua.indexOf("Opera") > -1) {
      browser = "Opera";
    } else if (ua.indexOf("Vivaldi") > -1) {
      browser = "Vivaldi";
    } else if (ua.indexOf("Brave") > -1) {
      browser = "Brave";
    } else if (ua.indexOf("Chrome") > -1) {
      browser = "Chrome";
    } else if (ua.indexOf("Safari") > -1) {
      browser = "Safari";
    }

    return { browser, isAndroid, isIOS, isDesktop };
  }

  // Step-by-step install instructions for the detected browser/platform only.
  function getInstallSteps(info) {
    // iOS: every browser routes installs through Share → Add to Home Screen.
    if (info.isIOS) {
      return [
        tr("d_install_ios_1", "Tap the <strong>Share</strong> button (the square with an up arrow)."),
        tr("d_install_ios_2", "Scroll down and tap <strong>Add to Home&nbsp;Screen</strong>."),
        tr("d_install_ios_3", "Confirm the name, then tap <strong>Add</strong> in the top right."),
      ];
    }

    // Android Firefox uses its own menu wording.
    if (info.isAndroid && info.browser === "Firefox") {
      return [
        tr("d_install_android_firefox_1", "Tap the <strong>three-dot</strong> menu (top right)."),
        tr("d_install_android_firefox_2", "Tap <strong>Install</strong> or <strong>Add to Home&nbsp;Screen</strong>."),
        tr("d_install_android_firefox_3", "Confirm — the icon appears in your app drawer, just like any other app."),
      ];
    }

    // Android: Chrome, Edge, Brave, Opera, Vivaldi, Samsung Internet, etc.
    if (info.isAndroid) {
      return [
        tr("d_install_android_1", "Tap the <strong>three-dot</strong> menu (top right)."),
        tr("d_install_android_2", "Tap <strong>Install app</strong> (or <strong>Add to Home&nbsp;Screen</strong> on older Chrome)."),
        tr("d_install_android_3", "Confirm — the icon appears in your app drawer and home screen."),
      ];
    }

    // Desktop Firefox does not support installing a site as a standalone app.
    if (info.browser === "Firefox") {
      return [
        tr("d_install_firefox_1", "Firefox doesn't install websites as a standalone app."),
        tr("d_install_firefox_2", "Set it as your homepage instead: menu <strong>☰</strong> &rarr; Settings &rarr; Home &rarr; Homepage &amp; new windows &rarr; Custom URLs, then enter this address."),
      ];
    }

    // Desktop Chromium-based browsers (Chrome, Edge, Brave, Opera, Vivaldi).
    return [
      tr("d_install_chromium_1", "Look for the <strong>install icon</strong> (a small monitor with a downward arrow) in the address bar."),
      tr("d_install_chromium_2", "Click it and choose <strong>Install</strong> in the popup."),
      tr("d_install_chromium_3", "The app then opens in its own window &mdash; like a standalone application."),
    ];
  }

  // Check if the install banner has been dismissed.
  const bannerDismissed =
    window.handiNs.get("installBannerDismissed") === "true";

  // =========================================================
  // PWA INSTALL BANNER
  // =========================================================
  const installBannerShown = false;

  function showInstallBanner() {
    // Styling comes from the .notice-box classes (see css/layout.css and
    // each theme's :root --notice-* variables) so it inherits the active
    // theme instead of clashing with it.
    const bannerDiv = document.createElement("div");
    bannerDiv.className = "notice-box notice-box--info";

    const bannerText = document.createElement("span");
    bannerText.className = "notice-box__text";

    // When the page is an admin-signed handi-page (ADMIN=1), name the app after
    // the pack so the install prompt reads "Install <theme name> on your device"
    // rather than the generic HandiHomepage wording.
    var isAdminPack = false;
    try {
      isAdminPack =
        window.HANDI_PACK_ADMIN === 1 ||
        window.HANDI_PACK_ADMIN === true ||
        localStorage.getItem("handiPackAdmin") === "1";
    } catch (e) {}
    var packName = "";
    try {
      packName = (window.handiNs.get("handiPackName") || "").trim();
    } catch (e) {}

    var installTitle;
    if (isAdminPack && packName) {
      // Escape the pack name before inserting into innerHTML — it originates
      // from the ?handi-pack= URL value.
      var safeName = String(packName).replace(/[&<>"']/g, function (ch) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
      });
      // Get the localized template (falling back to the English "{NAME}"
      // template) and substitute the pack name for the {NAME} placeholder.
      var template = tr("d_installTitlePack", "Install {NAME} on your device");
      installTitle = template.replace("{NAME}", safeName);
    } else {
      installTitle = tr("d_installTitle", "Install HandiHomepage on your device");
    }
    bannerText.innerHTML = "<strong>&#x1F4F2; " + installTitle + "</strong>";

    const btnGroup = document.createElement("span");
    btnGroup.className = "notice-box__actions";

    // Single button that flips between "Install" and "Close".
    const toggleBtn = document.createElement("button");
    toggleBtn.className = "notice-box__btn";
    toggleBtn.textContent = "\u{1F4F2} " + tr("d_install", "Install");

    // Small "✕" to permanently dismiss the banner.
    const closeBtn = document.createElement("button");
    closeBtn.className = "notice-box__close";
    closeBtn.textContent = "\u2715";
    closeBtn.setAttribute("aria-label", tr("d_installDismiss", "Dismiss install banner"));

    // The step-by-step instructions live as a direct child of the banner (a
    // flex-wrap container), so `.notice-box__instructions` (flex-basis:100%)
    // wraps onto its own full-width row instead of spilling off-screen.
    const instructionsEl = document.createElement("div");
    instructionsEl.className = "notice-box__instructions";
    instructionsEl.hidden = true;

    const ol = document.createElement("ol");
    ol.className = "notice-box__steps";
    instructionsEl.appendChild(ol);

    let expanded = false;
    toggleBtn.onclick = function () {
      expanded = !expanded;
      if (expanded) {
        // 2. Detect the browser, then 3. show only that browser's steps.
        const info = getBrowserInfo();
        const steps = getInstallSteps(info);
        ol.innerHTML = "";
        steps.forEach(function (step) {
          const li = document.createElement("li");
          li.innerHTML = step;
          ol.appendChild(li);
        });
        instructionsEl.hidden = false;
        // 4. Flip the button to "Close".
        toggleBtn.textContent = tr("d_close", "Close");
      } else {
        instructionsEl.hidden = true;
        toggleBtn.textContent = "\u{1F4F2} " + tr("d_install", "Install");
      }
    };

    closeBtn.onclick = function () {
      bannerDiv.remove();
      window.handiNs.set("installBannerDismissed", "true");
    };

    btnGroup.appendChild(toggleBtn);
    btnGroup.appendChild(closeBtn);
    bannerDiv.appendChild(bannerText);
    bannerDiv.appendChild(btnGroup);
    bannerDiv.appendChild(instructionsEl);

    function addBannerToPage() {
      const header = document.querySelector("header");
      if (header && header.parentNode) {
        // Place below the header, on top of the dashboard wrapper.
        header.parentNode.insertBefore(bannerDiv, header.nextSibling);
      } else {
        document.body.insertBefore(bannerDiv, document.body.firstChild);
      }
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", addBannerToPage);
    } else {
      addBannerToPage();
    }
  }

  if (!bannerDismissed) {
    // Show the banner unless the app is already running as an installed PWA.
    const isInstalled = window.matchMedia("(display-mode: standalone)").matches;
    if (!isInstalled) {
      showInstallBanner();
    }
  }

  // =========================================================
  // ROTATING MESSAGE BOX
  // Moved to js/core/module-buttons.js where it is rendered with
  // translated content (d_msg_* keys). This file now only handles
  // the PWA install banner.
  // =========================================================
})();
