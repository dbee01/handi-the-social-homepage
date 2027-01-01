/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */
// js/core/module-buttons.js – unified lock, info, pin buttons
(function () {
  console.log("[module-buttons] v2 loaded – translations enabled");
  // =========================================================
  // MODULE HELP TEXTS
  // =========================================================
  // Module ID → language key mapping
  const helpKeyMap = {
    gallery: "h_gallery",
    live_bus: "h_live_bus",
    music: "h_music",
    news: "h_news",
    email: "h_email",
    flip: "h_flip",
    lemmy: "h_lemmy",
    newsletter: "h_newsletter",
    sports: "h_sports",
    social: "h_social",
    radio: "h_radio",
    emergency_alert: "h_emergency_alert",
    phone: "h_phone",
    chat: "h_chat",
    calendar: "h_calendar",
    events: "h_events",
    fitness: "h_fitness",
    "github-user": "h_github_user",
    "github-repo": "h_github_repo",
    "handi-phone": "h_handi_phone",
    "sim-phone": "h_sim_phone",
    channel1: "h_channel1",
    channel2: "h_channel2",
    channel3: "h_channel3",
    channel4: "h_channel4",
        llm: "h_llm",
            task: "h_task",
            cast: "h_cast",
            support: "h_support",
          };

  // Shortcut for translations (also used below in addModuleControls)
  function tr(key, fallback) {
    const t = window.t || function (k, f) { return f || k; };
    return t(key, fallback);
  }

  // ----- Help modal (singleton) -----
  let modal = null;
  let modalOverlay = null;

  function createModal() {
    modalOverlay = document.createElement("div");
    modalOverlay.className = "help-modal-overlay";
    modalOverlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            z-index: 10001;
            display: none;
            align-items: center;
            justify-content: center;
        `;
    modal = document.createElement("div");
    modal.className = "help-modal";
    modal.style.cssText = `
            max-width: 90%;
            width: 500px;
            border-radius: 24px;
            box-shadow: 0 10px 30px rgba(0,0,0,0.3);
            padding: 0;
            position: relative;
            font-family: inherit;
            font-size: 1rem;
            line-height: 1.5;
            color: #1e1e1e;
            border: 1px solid #cbd5e1;
        `;
    modal.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 1px solid #e2e8f0;">
                    <span style="font-weight: 700; font-size: 1.2rem;"><i class="fa-solid fa-circle-info"></i> ${tr("h_modalTitle", "Module Help")}</span>
                    <button class="help-modal-close" style="background: none; border: none; font-size: 1.5rem; cursor: pointer; padding: 0; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; transition: background 0.2s;">&times;</button>
                </div>
                <div class="help-modal-body" style="padding: 20px;"></div>
                <div style="padding: 12px 20px 20px; text-align: center;">
                    <button class="help-modal-ok" style="border: none; border-radius: 40px; padding: 8px 24px; font-size: 0.9rem; cursor: pointer; font-weight: bold;">${tr("h_gotIt", "Got it")}</button>
                </div>
            `;
    modalOverlay.appendChild(modal);
    document.body.appendChild(modalOverlay);

    const closeModal = () => (modalOverlay.style.display = "none");
    modal
      .querySelector(".help-modal-close")
      .addEventListener("click", closeModal);
    modal.querySelector(".help-modal-ok").addEventListener("click", closeModal);
    modalOverlay.addEventListener("click", (e) => {
      if (e.target === modalOverlay) closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modalOverlay.style.display === "flex")
        closeModal();
    });
  }

  function showHelp(moduleId) {
    if (!modal) createModal();
    const key = helpKeyMap[moduleId];
    const bodyEl = modal.querySelector(".help-modal-body");
    bodyEl.innerHTML =
      (key && tr(key, "")) ||
      "<strong>ℹ️ " + moduleId + "</strong><br><br>" + tr("h_noHelp", "No specific help available.");
    modalOverlay.style.display = "flex";
  }

  // =========================================================
  // ROTATING MESSAGE BOX (translated dashboard tips)
  // Content comes from messages/<id>.json (selected by the signed `id` and
  // loaded in index.html into window.handiPackMessages) when present; the
  // d_msg_* language keys below are the universal fallback otherwise.
  // =========================================================
  function defaultMessageTexts() {
    return [
      tr(
        "d_msg_1",
        '💰 Do you have money issues? Contact the government agency <a href="https://mabs.ie/">MABS</a> for assistance.',
      ),
      tr(
        "d_msg_2",
        '👬 We all could do with a friend sometime; talk to <a href="https://www.alone.ie/">ALONE</a> if you feel like reaching out.',
      ),
      tr(
        "d_msg_3",
        "🔒 Surf the Web securely with the reputable <a href='https://www.tkqlhce.com/click-101722909-13792632'> Proton VPN & Email</a> service. <sup>(affiliate)</sup>",
      ),
      tr(
        "d_msg_4",
        '🆘 Add your medical information to your mobile phone now: Click Settings -> search: "Emergency" -> update with your details',
      ),
      tr(
        "d_msg_5",
        "🚑 Need help quick? Configure your <a href='https://support.google.com/android/answer/9319337?hl=en-GB'>Android phone</a> or <a href='https://support.apple.com/en-gb/guide/personal-safety/ips4f0cd709b/web'>Apple phone and watch</a> to send an alert to the emergency services with your location when you press the power button on your device 5 or more times!",
      ),
      tr(
        "d_msg_6",
        "📻 Turn off all audio channels on this dashboard by pressing the speaker icon (left of page footer at bottom of your screen).",
      ),
    ];
  }

  // Resolve the active message list: pack-specific JSON first, else defaults.
  function currentMessages() {
    const pack = window.handiPackMessages;
    if (Array.isArray(pack) && pack.length) {
      return pack.map(function (m) {
        return typeof m === "string" && m ? m : "";
      }).filter(Boolean);
    }
    return defaultMessageTexts();
  }

  let msgIndex = 0;
  let msgRotationInterval = null;
  let messageTexts = [];

  function createMessageBox() {
    // Styling comes from the .notice-box classes (css/layout.css +
    // each theme's --notice-* variables) so it matches the active theme.
    messageTexts = currentMessages();
    if (!messageTexts.length) return;

    const msgDiv = document.createElement("div");
    msgDiv.className = "notice-box";

    const textSpan = document.createElement("span");
    textSpan.className = "notice-box__text";
    textSpan.innerHTML = messageTexts[msgIndex];

    const closeBtn = document.createElement("button");
    closeBtn.className = "notice-box__close";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", tr("d_msg_close", "Dismiss message"));

    closeBtn.onclick = function () {
      msgDiv.remove();
      if (msgRotationInterval) {
        clearInterval(msgRotationInterval);
      }
    };

    msgDiv.appendChild(textSpan);
    msgDiv.appendChild(closeBtn);

    function rotateMessage() {
      msgIndex = (msgIndex + 1) % messageTexts.length;
      textSpan.innerHTML = messageTexts[msgIndex];
    }

    msgRotationInterval = setInterval(rotateMessage, 12000);

    // Stack directly below the install banner when it is shown,
    // otherwise fall back to below the header.
    const header = document.querySelector("header");
    const installBanner = document.querySelector(".notice-box--info");
    if (installBanner && installBanner.parentNode) {
      installBanner.parentNode.insertBefore(msgDiv, installBanner.nextSibling);
    } else if (header && header.parentNode) {
      header.parentNode.insertBefore(msgDiv, header.nextSibling);
    } else {
      document.body.insertBefore(msgDiv, document.body.firstChild);
    }
  }

  function initMessageBox() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", createMessageBox);
    } else {
      createMessageBox();
    }
  }

  // Show the rotating header messages only in seniors mode. In normal
  // mode they are suppressed so they don't clutter the dashboard.
  const seniorsMode = (() => {
    try {
      if (new URLSearchParams(window.location.search).get("seniors") === "1") {
        return true;
      }
      return (
        localStorage.getItem("handiSeniors") === "1" ||
        localStorage.getItem("handiPackSeniors") === "1"
      );
    } catch (e) {
      return false;
    }
  })();
  if (seniorsMode) {
    initMessageBox();
    // If pack-specific messages (messages/<id>.json) resolve after the box was
    // already rendered with defaults, rebuild it so it shows the pack content.
    window.addEventListener("handiPackMessagesLoaded", function () {
      // Only re-init when there wasn't a box yet, or replace the current one.
      const existing = document.querySelector(".notice-box");
      msgIndex = 0;
      if (msgRotationInterval) clearInterval(msgRotationInterval);
      msgRotationInterval = null;
      if (existing) existing.remove();
      createMessageBox();
    });
  }

  // ----- Pin logic (replaces pins.js) -----
  function moveItemToTop(panel, grid) {
    const firstUnpinned = [...grid.children].find(
      (el) => !el.classList.contains("is-pinned"),
    );
    if (firstUnpinned) grid.insertBefore(panel, firstUnpinned);
    else grid.prepend(panel);
  }

  function moveItemToBottom(panel, grid) {
    grid.appendChild(panel);
  }

  function refreshLayout() {
    if (window.packeryInstance) {
      window.packeryInstance.reloadItems();
      requestAnimationFrame(() => window.packeryInstance.layout());
    }
  }

  // ----- Build unified controls for a module -----
  function addModuleControls(moduleElement) {
    const moduleId = moduleElement.getAttribute("id");
    if (!moduleId) return;

    const grid = document.getElementById("dashboard-grid");
    if (!grid) return;

    // Create or reuse controls container
    let controlsDiv = moduleElement.querySelector(".module-controls");
    if (!controlsDiv) {
      controlsDiv = document.createElement("div");
      controlsDiv.className = "module-controls";
      controlsDiv.style.cssText = `
              position: absolute;
              top: 12px;
              right: 12px;
              display: flex;
              gap: 8px;
              z-index: 10;
          `;
      moduleElement.appendChild(controlsDiv);
    }

    // 1. Lock button (move existing if present, skip if already in controls)
        let lockBtn = null;
        // Skip modules that don't have sound locks
        if (!["task", "news", "calendar", "chat", "social", "gallery", "live_bus", "llm"].includes(moduleId)) {
        if (
          !controlsDiv.querySelector(
            ".emergency-lock-toggle, .radio-lock-toggle, .music-lock-toggle, .phone-lock-toggle, .cast-lock-toggle",
          )
        ) {
          const possibleLockSelectors = [
            ".radio-lock-toggle",
            ".music-lock-toggle",
            ".phone-lock-toggle",
            ".emergency-lock-toggle",
            ".cast-lock-toggle",
          ];
          for (const sel of possibleLockSelectors) {
            const found = moduleElement.querySelector(sel);
            if (found) {
              lockBtn = found;
              break;
            }
          }
        }
        }
    if (lockBtn) {
      lockBtn.style.order = "0";
      // Move lock button into controls (preserve its event listeners)
      lockBtn.remove();
      controlsDiv.appendChild(lockBtn);
      lockBtn.style.position = "relative";
      lockBtn.style.top = "auto";
      lockBtn.style.right = "auto";
      // Preserve red/green lock color
      const icon = lockBtn.querySelector("i");
      if (icon && icon.style.color) {
        lockBtn.style.color = icon.style.color;
      }
    }

    // 2. Info button
    if (!controlsDiv.querySelector(".module-info-btn")) {
      const infoBtn = document.createElement("button");
      infoBtn.className = "module-info-btn";
      infoBtn.style.order = "1";
      infoBtn.innerHTML = '<i class="fa-solid fa-circle-info"></i>';
      infoBtn.title = tr("h_helpButton", "Help");
      infoBtn.setAttribute("aria-label", tr("h_helpAria", "Help for this module"));
      infoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showHelp(moduleId);
      });
      controlsDiv.appendChild(infoBtn);
    }

    // 3. Pin button (create new, or use existing if found somewhere)
    if (!controlsDiv.querySelector(".pin-btn")) {
      let pinBtn = moduleElement.querySelector(".pin-btn");
      if (!pinBtn) {
        pinBtn = document.createElement("button");
        pinBtn.className = "pin-btn";
        pinBtn.style.order = "2";
        pinBtn.innerHTML = '<i class="fa-solid fa-thumbtack"></i>';
        pinBtn.title = tr("h_pinToTop", "Pin to top");
      } else {
        // Remove from old position
        pinBtn.remove();
      }
      // Update pin icon based on current pinned state
      const isPinned = moduleElement.classList.contains("is-pinned");
      if (isPinned) {
        pinBtn.classList.add("pinned");
        pinBtn.title = tr("h_unpin", "Unpin");
      } else {
        pinBtn.classList.remove("pinned");
        pinBtn.title = tr("h_pinToTop", "Pin to top");
      }
      pinBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const panel = moduleElement;
        const currentlyPinned = panel.classList.contains("is-pinned");
        if (currentlyPinned) {
          panel.classList.remove("is-pinned");
          pinBtn.classList.remove("pinned");
          pinBtn.title = tr("h_pinToTop", "Pin to top");
          moveItemToBottom(panel, grid);
        } else {
          panel.classList.add("is-pinned");
          pinBtn.classList.add("pinned");
          pinBtn.title = tr("h_unpin", "Unpin");
          moveItemToTop(panel, grid);
        }
        refreshLayout();
      });
      controlsDiv.appendChild(pinBtn);
    }

    // Style all buttons uniformly
    const buttons = controlsDiv.querySelectorAll("button");
    buttons.forEach((btn) => {
      btn.style.width = "44px";
      btn.style.height = "44px";
      btn.style.borderRadius = "12px";
      btn.style.fontSize = "1.2rem";
      btn.style.cursor = "pointer";
      btn.style.display = "inline-flex";
      btn.style.alignItems = "center";
      btn.style.justifyContent = "center";
      btn.style.transition = "background 0.2s";
      btn.addEventListener("mouseenter", () => (btn.style.background = ""));
      btn.addEventListener("mouseleave", () => (btn.style.background = ""));
    });

    // Ensure module has relative positioning
    if (window.getComputedStyle(moduleElement).position !== "relative") {
      moduleElement.style.position = "relative";
    }

    moduleElement.appendChild(controlsDiv);
  }

  // ----- Initialise all modules and watch for new ones -----
  function scanAll() {
    document.querySelectorAll(".dashboard-item").forEach(addModuleControls);
  }

  function init() {
    const dashboard = document.getElementById("dashboard-grid");
    if (!dashboard) return;

    document.querySelectorAll(".dashboard-item").forEach(addModuleControls);

    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (
            node.nodeType === 1 &&
            node.classList &&
            node.classList.contains("dashboard-item")
          ) {
            addModuleControls(node);
          }
        });
      });
    });
    observer.observe(dashboard, { childList: true, subtree: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // Expose for re-scan after modules initialize
  window.refreshModuleControls = scanAll;
})();
