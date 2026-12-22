/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// js/core/message.js
(function () {
  // Detect browser type and platform
  function getBrowserInfo() {
    const ua = navigator.userAgent;
    let browser = "unknown";
    let instructions = "";

    // Platform detection: Android vs iOS vs desktop.
    const isAndroid = ua.indexOf("Android") > -1;
    const isIOS = /\(iPad|iPhone|iPod/.test(ua);
    const isDesktop = !isAndroid && !isIOS;

    if (
      ua.indexOf("Chrome") > -1 &&
      ua.indexOf("Edge") === -1 &&
      ua.indexOf("OPR") === -1
    ) {
      browser = "Chrome";
      instructions =
        "Click the three dots ⋮ → Settings → On startup → Open a specific page → Add a new page → Enter: https://senior.handihomepage.com";
    } else if (ua.indexOf("Firefox") > -1) {
      browser = "Firefox";
      instructions =
        "Click the menu ☰ → Settings → Home → Homepage and new windows → Custom URLs → Enter: https://senior.handihomepage.com";
    } else if (ua.indexOf("Edg") > -1) {
      browser = "Edge";
      instructions =
        "Click the three dots ⋯ → Settings → Start, home, and new tabs → When Edge starts → Open these pages → Add a new page → Enter: https://senior.handihomepage.com";
    } else if (ua.indexOf("Safari") > -1 && ua.indexOf("Chrome") === -1) {
      browser = "Safari";
      instructions =
        "Click Safari → Preferences → General → Homepage → Enter: https://senior.handihomepage.com → Set as homepage";
    } else if (ua.indexOf("OPR") > -1 || ua.indexOf("Opera") > -1) {
      browser = "Opera";
      instructions =
        "Click the O menu → Settings → On startup → Open a specific page → Add a new page → Enter: https://senior.handihomepage.com";
    } else if (ua.indexOf("Vivaldi") > -1) {
      browser = "Vivaldi";
      instructions =
        "Click the V menu → Settings → General → Startup → Homepage → Enter: https://senior.handihomepage.com";
    } else if (ua.indexOf("Brave") > -1) {
      browser = "Brave";
      instructions =
        "Click the hamburger menu ☰ → Settings → Get started → On startup → Open a specific page → Add a new page → Enter: https://senior.handihomepage.com";
    }

    return { browser, instructions, isAndroid, isIOS, isDesktop };
  }

  const browserInfo = getBrowserInfo();

  // Check if install banner has been dismissed
  const bannerDismissed =
    window.handiNs.get("installBannerDismissed") === "true";

  // =========================================================
  // PWA INSTALL BANNER
  // =========================================================
  let deferredPrompt = null;
  let installBannerShown = false;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (!bannerDismissed && !installBannerShown) {
      installBannerShown = true;
      showInstallBanner();
    }
  });

  if (!bannerDismissed) {
    // Also check if already installed (display-mode: standalone)
    const isInstalled = window.matchMedia("(display-mode: standalone)").matches;

    if (!isInstalled) {
      installBannerShown = true;
      showInstallBanner();
    }
  }

  function showInstallBanner() {
    // Styling comes from the .notice-box classes (see css/layout.css and
    // each theme's :root --notice-* variables) so it inherits the active
    // theme instead of clashing with it.
    const bannerDiv = document.createElement("div");
    bannerDiv.className = "notice-box notice-box--info";

    const bannerText = document.createElement("span");
    bannerText.className = "notice-box__text";
    bannerText.innerHTML = `
                <strong>📲 Install HandiHomepage on your device</strong>
            `;

    const btnGroup = document.createElement("span");
    btnGroup.className = "notice-box__actions";

    const installBtn = document.createElement("button");
    installBtn.className = "notice-box__btn";
    installBtn.textContent = "📲 Install";

    installBtn.onclick = async function () {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const result = await deferredPrompt.userChoice;
        if (result.outcome === "accepted") {
          console.log("User installed the PWA");
        }
        deferredPrompt = null;
      } else {
        // Fallback: show the single install instruction for the detected browser/platform.
        installBtn.textContent = "✓ Installed?";
        installBtn.classList.add("notice-box__btn--done");
        bannerText.innerHTML = `
          <strong>📲 Install HandiHomepage on your device</strong>
        `;

        const instructionsEl = document.createElement("div");
        instructionsEl.className = "notice-box__instructions";

        // One step per line, shown based on the detected browser/platform.
        const steps = [];
        if (browserInfo.isAndroid && browserInfo.browser === "Firefox") {
          steps.push("Tap the three-dot menu (top&nbsp;right).");
          steps.push("Look for <strong>Install</strong> or <strong>Add to Home&nbsp;Screen</strong>.");
          steps.push("Confirm — the icon shows up in the app drawer just like Chrome.");
        } else if (browserInfo.isAndroid) {
          steps.push("Tap the three-dot menu (top&nbsp;right).");
          steps.push("Tap <strong>Install app</strong> (or <strong>Add to Home&nbsp;Screen</strong> on older Chrome).");
          steps.push("Confirm — the icon appears in the app drawer and home screen.");
        } else if (browserInfo.isIOS || browserInfo.browser === "Safari") {
          steps.push("Tap the share button (the square with an arrow pointing up).");
          steps.push("Scroll down and tap <strong>Add to Home&nbsp;Screen</strong>.");
          steps.push("Confirm the name, then tap <strong>Add</strong> in the top right.");
        } else if (browserInfo.isDesktop) {
          steps.push("Look for the install icon (a small monitor with a downward arrow) in the address bar.");
          steps.push("Click it and confirm the install in the popup.");
          steps.push("The app then opens in its own window — like a standalone application.");
        }

        const ol = document.createElement("ol");
        ol.className = "notice-box__steps";
        steps.forEach((step) => {
          const li = document.createElement("li");
          li.innerHTML = step;
          ol.appendChild(li);
        });
        instructionsEl.appendChild(ol);
        btnGroup.appendChild(instructionsEl);
      }
    };

    const closeBtn = document.createElement("button");
    closeBtn.className = "notice-box__close";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", "Dismiss install banner");

    closeBtn.onclick = function () {
      bannerDiv.remove();
      window.handiNs.set("installBannerDismissed", "true");
    };

    btnGroup.appendChild(installBtn);
    btnGroup.appendChild(closeBtn);
    bannerDiv.appendChild(bannerText);
    bannerDiv.appendChild(btnGroup);

    function addBannerToPage() {
      const header = document.querySelector("header");
      if (header && header.parentNode) {
        // Place below the header, on top of the dashboard wrapper,
        // directly above the rotating messages box.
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

  // =========================================================
  // ROTATING MESSAGE BOX
  // Moved to js/core/module-buttons.js where it is rendered with
  // translated content (d_msg_* keys). This file now only handles
  // the PWA install banner.
  // =========================================================
})();
