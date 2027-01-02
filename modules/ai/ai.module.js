/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 */
// modules/ai/ai.module.js
// AI chat for Irish seniors — a single online model (OpenAI via /api/ai/chat).
// Also offers curated quick-question chips (data/faq/), voice input (Web
// Speech API) and screenshot OCR (/api/ai/ocr).

const CHAT_STORAGE = "handiLlmHistory";

function loadHistory() {
  try { return JSON.parse(window.handiNs.get(CHAT_STORAGE)) || []; }
  catch (e) { return []; }
}

function saveHistory(msgs) {
  const trimmed = msgs.slice(-100);
  window.handiNs.set(CHAT_STORAGE, JSON.stringify(trimmed));
}

export default async function initAi(container) {
  const t = window.t || function (k, e) { return e || k; };
  const pinBtn = container.querySelector(".pin-btn");
  container.innerHTML = "";
  if (pinBtn) container.prepend(pinBtn);

  const title = document.createElement("div");
  title.className = "panel-title";
  // The AI element is always labelled "AI Tech Support" regardless of the
  // active language pack (the module is branded as the tech-support assistant).
  title.innerHTML = '<i class="fa-solid fa-headset"></i> AI Tech Support';
  const helpBtn = document.createElement("button");
  helpBtn.className = "llm-help-btn";
  // helpBtn.innerHTML = '<i class="fa-solid fa-circle-info"></i>';
  helpBtn.title = t("d_help", "Help");
  title.appendChild(helpBtn);
  container.appendChild(title);

  const content = document.createElement("div");
  content.className = "llm-content";
  container.appendChild(content);

  const parentItem = container.closest(".dashboard-item");
  if (parentItem) parentItem.dataset.module = "llm";

  let chatHistory = loadHistory();

  // FAQ library state. The quick-question chips come from data/faq/manifest.json
  // (one question per .json file — see scripts/generate-faq-manifest.js).
  let faqManifest = null;
  let faqCache = {}; // id -> full FAQ object (with steps)

  // Voice input state (Web Speech API). Available on Chrome/Edge/Safari;
  // hidden entirely when unsupported so no UI is shown on older browsers.
  let recognition = null;
  let isListening = false;

  function speechSupported() {
    return !!(
      typeof window !== "undefined" &&
      (window.SpeechRecognition || window.webkitSpeechRecognition)
    );
  }

  function startVoice() {
    if (!speechSupported()) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!recognition) {
      recognition = new SR();
      recognition.lang = navigator.language || "en-IE";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript =
          event.results && event.results[0] && event.results[0][0]
            ? event.results[0][0].transcript
            : "";
        const input = content.querySelector("#llmInput");
        if (input && transcript) {
          input.value = transcript.trim();
          input.focus();
        }
        stopListening();
      };
      recognition.onerror = () => stopListening();
      recognition.onend = () => stopListening();
    }

    const micBtn = content.querySelector("#llmMicBtn");
    try {
      recognition.start();
      isListening = true;
      if (micBtn) {
        micBtn.classList.add("llm-mic-active");
        micBtn.innerHTML = '<i class="fa-solid fa-microphone-slash"></i>';
      }
    } catch (e) {
      console.warn("Voice start failed:", e);
      stopListening();
    }
  }

  function stopListening() {
    if (!isListening) return;
    isListening = false;
    const micBtn = content.querySelector("#llmMicBtn");
    if (micBtn) {
      micBtn.classList.remove("llm-mic-active");
      micBtn.innerHTML = '<i class="fa-solid fa-microphone"></i>';
    }
    try { if (recognition) recognition.stop(); } catch (e) {}
  }

  // Read a File into a base64 data URL (via FileReader).
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read image"));
      reader.readAsDataURL(file);
    });
  }

  // Send a screenshot to the server OCR endpoint and return the reply text.
  async function ocrScreenshot(dataUrl) {
    const res = await fetch("/api/ai/ocr", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl }),
    });
    if (!res.ok) {
      let msg = "OCR " + res.status;
      try {
        const j = await res.json();
        if (j && j.message) msg = j.message;
      } catch (e) {}
      if (window.logEvent) window.logEvent(1, "ai_ocr_error", { status: res.status });
      throw new Error(msg);
    }
    const data = await res.json();
    if (window.logEvent) window.logEvent(2, "ai_ocr_success", {});
    return data.reply || data.text || "";
  }

  // Send conversation history to the server chat endpoint (OpenAI) and return
  // the assistant reply text. Logs only anonymized metadata (message count),
  // never the conversation content, to preserve privacy.
  async function serverChat(messages) {
    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages }),
    });
    if (!res.ok) {
      let msg = "Chat " + res.status;
      try {
        const j = await res.json();
        if (j && j.message) msg = j.message;
      } catch (e) {}
      if (window.logEvent) window.logEvent(1, "ai_chat_error", { status: res.status });
      throw new Error(msg);
    }
    const data = await res.json();
    if (window.logEvent) window.logEvent(2, "ai_chat_reply", { messages: messages.length });
    return data.reply || "";
  }

  async function loadFaqManifest() {
    if (faqManifest) return faqManifest;
    const res = await fetch("/data/faq/manifest.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("FAQ manifest " + res.status);
    faqManifest = await res.json();
    return faqManifest;
  }

  async function loadFaq(id) {
    if (faqCache[id]) return faqCache[id];
    const res = await fetch("/data/faq/" + encodeURIComponent(id) + ".json", {
      cache: "no-cache",
    });
    if (!res.ok) throw new Error("FAQ " + res.status);
    const faq = await res.json();
    faqCache[id] = faq;
    return faq;
  }

  // Render a curated answer's steps as chat bubbles and remember them in
  // history so the conversation reads naturally.
  function showCuratedAnswer(faq) {
    chatHistory.push({ role: "user", content: faq.question });
    const firstLine =
      faq.steps && faq.steps.length
        ? faq.steps.map((s) => "• " + s.title + ": " + s.body).join("\n")
        : faq.answer || "";
    chatHistory.push({ role: "assistant", content: firstLine });
    saveHistory(chatHistory);
    if (window.logEvent) window.logEvent(2, "ai_faq_hit", { id: faq.id || null });
    render();
    requestAnimationFrame(() => window.refreshDashboardLayout());
  }

  // Pick the best-matching FAQ for a typed question using keyword overlap.
  function bestFaqMatch(text) {
    if (!faqManifest || !faqManifest.entries) return null;
    const words = text.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean);
    if (!words.length) return null;
    let best = null;
    let bestScore = 0;
    for (const e of faqManifest.entries) {
      const kw = (e.keywords || []).map((k) => k.toLowerCase());
      let score = 0;
      for (const w of words) {
        if (kw.indexOf(w) !== -1) score++;
      }
      if (score > bestScore) { bestScore = score; best = e; }
    }
    return bestScore > 0 ? best : null;
  }

  function escapeHtml(str) {
    if (!str) return "";
    return str.replace(/[&<>]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[m]);
  }

  function scrollToBottom() {
    const msgs = content.querySelector("#llmMessages");
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  }

  function quickChipsHtml() {
    const entries = (faqManifest && faqManifest.entries) || [];
    if (!entries.length) return "";
    return (
      '<div class="llm-quick-chips" id="llmQuickChips">' +
      entries
        .map(
          (e) =>
            '<button type="button" class="llm-chip" data-faq-id="' +
            escapeHtml(e.id) +
            '">' +
            escapeHtml(e.shortLabel || e.question) +
            "</button>",
        )
        .join("") +
      "</div>"
    );
  }

  function render() {
    content.innerHTML =
      '<div class="llm-controls">' +
      '<button id="llmClearBtn" class="llm-clear-btn" title="' +
      t("d_llmClear", "Clear chat") +
      '">🗑</button>' +
      '<button id="llmFullscreenBtn" class="llm-fullscreen-btn" title="' +
      t("d_fullScreen", "Full Screen") +
      '"><i class="fa-solid fa-expand"></i></button>' +
      "</div>" +
      quickChipsHtml() +
      '<div class="llm-messages" id="llmMessages">' +
      (chatHistory.length === 0
        ? '<div class="module-empty"><i class="fa-solid fa-brain"></i><p>' +
          t("d_llmEmpty", "Ask a question and I will help.") +
          "</p></div>"
        : chatHistory
            .map(
              (m) =>
                '<div class="llm-msg llm-msg-' +
                m.role +
                '"><div class="llm-msg-role">' +
                (m.role === "user" ? t("d_llmYou", "You") : "HANDI") +
                '</div><div class="llm-msg-text">' +
                escapeHtml(m.content) +
                "</div></div>",
            )
            .join("")) +
      "</div>" +
      '<div class="llm-input-row">' +
      '<input type="text" id="llmInput" class="llm-input" placeholder="' +
      t("d_llmPlaceholder", "Ask something...") +
      '">' +
      (speechSupported()
        ? '<button id="llmMicBtn" class="llm-mic-btn" type="button" title="' +
          t("d_llmMic", "Speak instead of typing") +
          '"><i class="fa-solid fa-microphone"></i></button>'
        : "") +
      '<button id="llmShotBtn" class="llm-shot-btn" type="button" title="' +
      t("d_llmShot", "Attach a screenshot of the problem") +
      '"><i class="fa-solid fa-camera"></i></button><input type="file" id="llmShotFile" accept="image/*" hidden>' +
      '<button id="llmSendBtn" class="llm-send-btn">' +
      t("d_llmSend", "Send") +
      "</button>" +
      "</div>";

    const clearBtn = content.querySelector("#llmClearBtn");
    if (clearBtn)
      clearBtn.addEventListener("click", () => {
        chatHistory = [];
        saveHistory(chatHistory);
        render();
      });

    // Full-screen toggle: expands the whole AI module over the page and
    // clicking again reduces it back to its original dashboard slot.
    const fullscreenBtn = content.querySelector("#llmFullscreenBtn");
    if (fullscreenBtn) {
      let isFullscreen = false;
      const setIcon = () => {
        fullscreenBtn.innerHTML = isFullscreen
          ? '<i class="fa-solid fa-compress"></i>'
          : '<i class="fa-solid fa-expand"></i>';
        fullscreenBtn.title = isFullscreen
          ? t("d_reduce", "Reduce")
          : t("d_fullScreen", "Full Screen");
      };
      fullscreenBtn.addEventListener("click", () => {
        if (!parentItem) return;
        isFullscreen = !isFullscreen;
        if (isFullscreen) {
          parentItem.dataset.llmPrevStyle = parentItem.getAttribute("style") || "";
          parentItem.style.cssText =
            "position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:100000;" +
            "background:var(--bg,#ffffff);overflow:auto;padding:16px;box-sizing:border-box;" +
            "margin:0;max-width:100vw;";
        } else {
          parentItem.style.cssText = parentItem.dataset.llmPrevStyle || "";
          delete parentItem.dataset.llmPrevStyle;
        }
        setIcon();
        requestAnimationFrame(() => window.refreshDashboardLayout());
      });
    }
    content.querySelector("#llmSendBtn").addEventListener("click", send);
    content.querySelector("#llmInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") send();
    });

    // Voice input: start/stop the microphone when tapped.
    const micBtn = content.querySelector("#llmMicBtn");
    if (micBtn) {
      micBtn.addEventListener("click", () => {
        if (isListening) stopListening();
        else startVoice();
      });
    }

    // Screenshot: open the file picker, then send the image to the server
    // OCR endpoint. The OCR reply appears as an assistant message.
    const shotBtn = content.querySelector("#llmShotBtn");
    const shotFile = content.querySelector("#llmShotFile");
    if (shotBtn && shotFile) {
      shotBtn.addEventListener("click", () => shotFile.click());
      shotFile.addEventListener("change", async () => {
        const file = shotFile.files && shotFile.files[0];
        shotFile.value = "";
        if (!file) return;
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const userMsg = t("d_llmShotSent", "I'm sending a screenshot…");
          chatHistory.push({ role: "user", content: userMsg });
          saveHistory(chatHistory);
          render();
          const reply = await ocrScreenshot(dataUrl);
          chatHistory.push({ role: "assistant", content: reply });
          saveHistory(chatHistory);
        } catch (err) {
          console.error("Screenshot OCR error:", err);
          chatHistory.push({
            role: "assistant",
            content: "[" + t("d_error", "Error") + ": " + ((err && err.message) || err) + "]",
          });
          saveHistory(chatHistory);
        }
        render();
        requestAnimationFrame(() => window.refreshDashboardLayout());
      });
    }

    // Quick-question chips: clicking shows the curated step-by-step answer.
    content.querySelectorAll(".llm-chip").forEach((chip) => {
      chip.addEventListener("click", async () => {
        const id = chip.getAttribute("data-faq-id");
        try {
          const faq = await loadFaq(id);
          showCuratedAnswer(faq);
        } catch (err) {
          console.error("FAQ chip error:", err);
          const input = content.querySelector("#llmInput");
          if (input) {
            input.value = chip.textContent;
            input.focus();
          }
        }
      });
    });

    scrollToBottom();
  }

  async function send() {
    const input = content.querySelector("#llmInput");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";

    // If the typed question closely matches a curated FAQ, answer directly
    // from the library — accurate and instant.
    let matched = null;
    try {
      if (!faqManifest) await loadFaqManifest();
      matched = bestFaqMatch(text);
    } catch (e) {
      /* manifest unavailable — proceed to the online model */
    }
    if (matched) {
      try {
        const faq = await loadFaq(matched.id);
        chatHistory.push({ role: "user", content: faq.question });
        const body =
          faq.steps && faq.steps.length
            ? faq.steps.map((s) => "• " + s.title + ": " + s.body).join("\n")
            : faq.answer || "";
        chatHistory.push({ role: "assistant", content: body });
        saveHistory(chatHistory);
        render();
        requestAnimationFrame(() => window.refreshDashboardLayout());
        return;
      } catch (e) {
        /* matched entry missing — fall through to the online model */
      }
    }

    chatHistory.push({ role: "user", content: text });
    saveHistory(chatHistory);
    render();
    requestAnimationFrame(() => window.refreshDashboardLayout());

    // "Thinking…" bubble while the model generates.
    const msgs = content.querySelector("#llmMessages");
    const thinking = document.createElement("div");
    thinking.className = "llm-msg llm-msg-assistant";
    thinking.innerHTML =
      '<div class="llm-msg-role">HANDI</div><div class="llm-msg-text">…</div>';
    msgs.appendChild(thinking);
    scrollToBottom();

    try {
      const replyText = await serverChat(
        chatHistory.map((m) => ({ role: m.role, content: m.content })),
      );
      chatHistory.push({ role: "assistant", content: replyText || t("d_llmNoReply", "No reply.") });
      saveHistory(chatHistory);
    } catch (e) {
      console.error("AI chat error:", e);
      chatHistory.push({
        role: "assistant",
        content: "[" + t("d_error", "Error") + ": " + ((e && e.message) || e) + "]",
      });
      saveHistory(chatHistory);
    }
    render();
    requestAnimationFrame(() => window.refreshDashboardLayout());
  }

  // Help popup
  helpBtn.addEventListener("click", () => {
    const existing = document.querySelector(".llm-help-popup");
    if (existing) { existing.remove(); return; }
    const popup = document.createElement("div");
    popup.className = "llm-help-popup";
    popup.innerHTML =
      "<p><strong>" + t("d_llmHelpTitle", "Tech Support") + "</strong></p>" +
      '<ul class="llm-help-list">' +
      "<li>" + escapeHtml(t("d_llmHelpAsk", "Type a question and press Send for a step-by-step answer.")) + "</li>" +
      "<li>" + escapeHtml(t("d_llmHelpChips", "Tap a quick-question button to get instant help on a common topic.")) + "</li>" +
      "<li>" + escapeHtml(t("d_llmHelpVoice", "Tap the microphone to speak your question instead of typing.")) + "</li>" +
      "<li>" + escapeHtml(t("d_llmHelpShot", "Tap the camera to attach a screenshot of a problem and have it read for you.")) + "</li>" +
      "</ul>" +
      "<p>" + escapeHtml(t("d_llmHelpBody", "Get simple, step-by-step help on everyday tasks.")) + "</p>" +
      '<button class="llm-help-close">' + t("d_llmHelpOk", "Got it") + "</button>";
    popup.querySelector(".llm-help-close").addEventListener("click", () => popup.remove());
    container.appendChild(popup);
  });

  render();

  // Load the FAQ manifest in the background so the quick-question chips
  // appear as soon as they're fetched.
  loadFaqManifest()
    .then(() => {
      render();
      requestAnimationFrame(() => window.refreshDashboardLayout());
    })
    .catch((e) => console.warn("FAQ manifest unavailable:", e));

  // Re-flow the dashboard once the page has fully loaded.
  if (document.readyState === "complete") {
    requestAnimationFrame(() => window.refreshDashboardLayout());
  } else {
    window.addEventListener(
      "load",
      () => requestAnimationFrame(() => window.refreshDashboardLayout()),
      { once: true },
    );
  }
}
