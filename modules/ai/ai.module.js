/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */
// modules/ai/ai.module.js
// Offline AI chat — on-device LLM via transformers.js (ONNX Runtime WASM).
// Runs 100% locally: the runtime, WASM binaries and model are served by this
// app and cached by the service worker, so after first load there is no
// server or internet connection at all (no WebGPU / WebGL requirement).

const CHAT_STORAGE = "handiLlmHistory";
const MODEL_STORAGE = "handiAiModel";

// Models must exist under /models/<id>/ (see scripts/fetch-ai-assets.sh).
const MODELS = [
  {
    id: "SmolLM2-135M-Instruct",
    name: "SmolLM2 135M (fast)",
    size: "~140MB",
    dtype: "int8",
  },
];

// The server tier: no download, uses /api/ai/chat (OpenAI) for accurate,
// nuanced answers on capable devices. Shown alongside the on-device model.
const SERVER_MODEL_ID = "server";
const SERVER_MODEL = {
  id: SERVER_MODEL_ID,
  name: "AI (Smart)",
  size: "online",
  dtype: null,
};

function loadHistory() {
  try { return JSON.parse(window.handiNs.get(CHAT_STORAGE)) || []; }
  catch (e) { return []; }
}

function saveHistory(msgs) {
  const trimmed = msgs.slice(-100);
  window.handiNs.set(CHAT_STORAGE, JSON.stringify(trimmed));
}

// True when the model files are already stored by the service worker — the
// "first load takes a few minutes" note should only show once.
async function isModelCached() {
  try {
    return !!(await caches.match("/models/SmolLM2-135M-Instruct/model_int8.onnx"));
  } catch (e) {
    return false;
  }
}

export default async function initAi(container) {
  const t = window.t || function (k, e) { return e || k; };
  const pinBtn = container.querySelector(".pin-btn");
  container.innerHTML = "";
  if (pinBtn) container.prepend(pinBtn);

  const title = document.createElement("div");
  title.className = "panel-title";
  title.innerHTML =
    '<i class="fa-solid fa-brain"></i> ' + t("d_llm", "AI");
  const helpBtn = document.createElement("button");
  helpBtn.className = "llm-help-btn";
  helpBtn.innerHTML = '<i class="fa-solid fa-circle-info"></i>';
  helpBtn.title = t("d_help", "Help");
  title.appendChild(helpBtn);
  container.appendChild(title);

  const content = document.createElement("div");
  content.className = "llm-content";
  container.appendChild(content);

  const parentItem = container.closest(".dashboard-item");
  if (parentItem) parentItem.dataset.module = "ai";

  let engine = null;
  let chatHistory = loadHistory();
  let selectedModel = MODELS[0].id;
  let isDownloading = false;
  let isFirstLoad = true;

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
      throw new Error(msg);
    }
    const data = await res.json();
    return data.reply || data.text || "";
  }

  // Send conversation history to the server chat endpoint (OpenAI) and return
  // the assistant reply text.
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
      throw new Error(msg);
    }
    const data = await res.json();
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
  // history so the conversation reads naturally and offline mode gives a
  // correct, non-hallucinated answer.
  function showCuratedAnswer(faq) {
    chatHistory.push({ role: "user", content: faq.question });
    const firstLine =
      faq.steps && faq.steps.length
        ? faq.steps.map((s) => "• " + s.title + ": " + s.body).join("\n")
        : faq.answer || "";
    chatHistory.push({ role: "assistant", content: firstLine });
    saveHistory(chatHistory);
    render();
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

  function renderProgress(text, pct, icon) {
    content.innerHTML =
      '<div class="llm-progress"><i class="' +
      (icon || "fa-solid fa-download fa-bounce") +
      '"></i><p>' +
      escapeHtml(text) +
      "</p>" +
      (pct !== undefined
        ? '<div class="llm-progress-bar"><div style="width:' + Math.max(0, Math.min(100, pct)) + '%"></div></div>'
        : "") +
      "</div>";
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
    const allModels = MODELS.concat([SERVER_MODEL]);
    const modelOptions = allModels
      .map(
        (m) =>
          '<option value="' +
          m.id +
          '"' +
          (m.id === selectedModel ? " selected" : "") +
          ">" +
          escapeHtml(m.name + " (" + m.size + ")") +
          "</option>",
      )
      .join("");

    const serverMode = selectedModel === SERVER_MODEL_ID;
    const ready = serverMode || !!engine;

    content.innerHTML =
      '<div class="llm-controls">' +
      '<select id="llmModel" class="llm-model-select">' +
      modelOptions +
      "</select>" +
      '<button id="llmLoadBtn" class="llm-load-btn">' +
      (serverMode
        ? t("d_llmServer", "Online")
        : engine
          ? t("d_llmLoaded", "Loaded")
          : '<i class="fa-solid fa-download"></i> ' + t("d_llmLoad", "Load")) +
      '</button>' +
      '<button id="llmClearBtn" class="llm-clear-btn" title="' +
      t("d_llmClear", "Clear chat") +
      '">🗑</button>' +
      "</div>" +
      (isFirstLoad && !engine && !serverMode
        ? '<div class="llm-first-note">' +
          escapeHtml(
            t(
              "d_llmFirstLoad",
              "First download: the AI model (~140MB) is stored on this device. On the first try this can take a few minutes — later loads are instant.",
            ),
          ) +
          "</div>"
        : "") +
      quickChipsHtml() +
      '<div class="llm-messages" id="llmMessages">' +
      (chatHistory.length === 0
        ? '<div class="module-empty"><i class="fa-solid fa-brain"></i><p>' +
          t("d_llmEmpty", "Load the AI and start chatting.") +
          "</p></div>"
        : chatHistory
            .map(
              (m) =>
                '<div class="llm-msg llm-msg-' +
                m.role +
                '"><div class="llm-msg-role">' +
                (m.role === "user" ? t("d_llmYou", "You") : "AI") +
                '</div><div class="llm-msg-text">' +
                escapeHtml(m.content) +
                "</div></div>",
            )
            .join("")) +
      "</div>" +
      '<div class="llm-input-row">' +
      '<input type="text" id="llmInput" class="llm-input" placeholder="' +
      t("d_llmPlaceholder", "Ask something...") +
      '" ' +
      (ready ? "" : "disabled") +
      ">" +
      (speechSupported()
        ? '<button id="llmMicBtn" class="llm-mic-btn" type="button" title="' +
          t("d_llmMic", "Speak instead of typing") +
          '"><i class="fa-solid fa-microphone"></i></button>'
        : "") +
      '<button id="llmShotBtn" class="llm-shot-btn" type="button" title="' +
      t("d_llmShot", "Attach a screenshot of the problem") +
      '"><i class="fa-solid fa-camera"></i></button><input type="file" id="llmShotFile" accept="image/*" hidden>' +
      '<button id="llmSendBtn" class="llm-send-btn" ' +
      (ready ? "" : "disabled") +
      ">" +
      t("d_llmSend", "Send") +
      "</button>" +
      "</div>";

    content.querySelector("#llmLoadBtn").addEventListener("click", () => {
      if (selectedModel === SERVER_MODEL_ID) return; // server has no local model to load
      loadModel();
    });
    const modelSel = content.querySelector("#llmModel");
    if (modelSel)
      modelSel.addEventListener("change", () => {
        selectedModel = modelSel.value;
        render();
      });
    // Clear-chat (Trash) button is commented out; only bind the handler if
    // the button is present.
    const clearBtn = content.querySelector("#llmClearBtn");
    if (clearBtn)
      clearBtn.addEventListener("click", () => {
        chatHistory = [];
        saveHistory(chatHistory);
        if (engine && typeof engine.resetChat === "function") engine.resetChat();
        render();
      });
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
      });
    }

    // Quick-question chips: clicking shows the curated step-by-step answer
    // immediately (works offline / without the LLM loaded).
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

  async function loadModel() {
    if (isDownloading) return;
    if (selectedModel === SERVER_MODEL_ID) return; // server tier has nothing to download
    const sel = content.querySelector("#llmModel");
    if (sel) selectedModel = sel.value;
    if (!selectedModel) return;
    isDownloading = true;
    try {
      const modelDef = MODELS.find((m) => m.id === selectedModel) || MODELS[0];
      renderProgress(t("d_llmStarting", "Starting AI engine…"));

      const { pipeline, env } = await import("/js/vendor/transformers/transformers.js");

      // Offline-only: never contact the Hugging Face Hub.
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      env.localModelPath = "/models/";
      // The service worker caches model files (cache-first), so transformers.js
      // does not need its own browser-cache layer.
      env.useBrowserCache = false;
      env.backends.onnx.wasm.wasmPaths = "/js/vendor/transformers/onnxruntime-web/";
      env.backends.onnx.wasm.numThreads = 1;

      engine = await pipeline("text-generation", modelDef.id, {
        dtype: modelDef.dtype || "int8",
        device: "wasm",
        // Our model files sit at the repo root (no onnx/ subfolder), but
        // transformers.js defaults `subfolder` to "onnx" for these model
        // classes — override it so the ONNX weights are found locally.
        subfolder: "",
        progress_callback: (p) => {
          if (!p) return;
          if (p.status === "progress") {
            // In transformers.js v3 `progress` is already a percentage (0–100).
            const pct = Math.max(0, Math.min(100, Math.round(p.progress || 0)));
            renderProgress(t("d_llmDownloading", "Loading") + " " + pct + "%", pct);
          } else if (p.status === "done" && p.file === "model_int8.onnx") {
            // The big model file finished downloading. What follows — loading
            // the 130MB ONNX into the WASM engine and the warm-up run — is
            // silent and can take a minute or two on tablets, so say so
            // instead of looking hung at "100%".
            renderProgress(
              t(
                "d_llmPreparing",
                "Preparing model… (first load can take a minute or two on tablets)",
              ),
              undefined,
              "fa-solid fa-spinner fa-spin",
            );
          }
        },
      });
      isFirstLoad = false;
      render();
    } catch (e) {
      console.error("AI load error:", e);
      content.innerHTML =
        '<div class="module-empty"><i class="fa-solid fa-triangle-exclamation"></i><p>' +
        escapeHtml(t("d_llmFailed", "Failed to load the AI model.")) +
        "</p>" +
        (String((e && e.message) || e).indexOf("Failed to fetch") !== -1 ||
        String((e && e.message) || e).indexOf("404") !== -1
          ? '<p style="font-size:0.85rem;opacity:0.7;">' +
            escapeHtml(
              t(
                "d_llmAssetsMissing",
                "AI files are missing. Run scripts/fetch-ai-assets.sh once, then reload.",
              ),
            ) +
            "</p>"
          : "") +
        '<button id="llmRetryBtn" class="settings-link-btn">' +
        t("d_retry", "Retry") +
        "</button></div>";
      content.querySelector("#llmRetryBtn").onclick = () => {
        render();
        loadModel();
      };
    } finally {
      isDownloading = false;
    }
  }

  async function send() {
    const input = content.querySelector("#llmInput");
    const text = input.value.trim();
    const serverMode = selectedModel === SERVER_MODEL_ID;
    if (!text) return;
    if (!serverMode && !engine) return;
    input.value = "";

    // If the typed question closely matches a curated FAQ, answer directly
    // from the library — accurate even when the small on-device model would
    // otherwise guess. This is the "question → FAQ" fast path.
    let matched = null;
    try {
      if (!faqManifest) await loadFaqManifest();
      matched = bestFaqMatch(text);
    } catch (e) {
      /* manifest unavailable — fall through to LLM */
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
        return;
      } catch (e) {
        /* matched entry missing — fall through to LLM */
      }
    }

    chatHistory.push({ role: "user", content: text });
    saveHistory(chatHistory);
    render();

    // "Thinking…" bubble while the model generates.
    const msgs = content.querySelector("#llmMessages");
    const thinking = document.createElement("div");
    thinking.className = "llm-msg llm-msg-assistant";
    thinking.innerHTML =
      '<div class="llm-msg-role">AI</div><div class="llm-msg-text">…</div>';
    msgs.appendChild(thinking);
    scrollToBottom();

    try {
      let replyText = "";
      if (serverMode) {
        replyText = await serverChat(
          chatHistory.map((m) => ({ role: m.role, content: m.content })),
        );
      } else {
        // Lightweight persona for the on-device model: keep replies friendly,
        // plain and step-by-step. Prepended each turn (not persisted) so the
        // small model is nudged toward the right tone without bloating history.
        const persona = {
          role: "assistant",
          content:
            "I answer technology questions for seniors in friendly, plain " +
            "English, one step at a time, always patient.",
        };
        const history = chatHistory.map((m) => ({
          role: m.role,
          content: m.content,
        }));
        const output = await engine([persona, ...history], {
          max_new_tokens: 256,
          do_sample: true,
          temperature: 0.7,
          top_p: 0.9,
        });
        const gen = output && output[0] && output[0].generated_text;
        const last = Array.isArray(gen) ? gen[gen.length - 1] : null;
        replyText = last && last.content ? last.content : "";
        if (!replyText && gen && typeof gen === "string") replyText = gen;
        replyText = String(replyText).trim();
      }
      if (!replyText) replyText = t("d_llmNoReply", "No reply.");
      chatHistory.push({ role: "assistant", content: replyText });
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
  }

  // Help popup
  helpBtn.addEventListener("click", () => {
    const existing = document.querySelector(".llm-help-popup");
    if (existing) { existing.remove(); return; }
    const popup = document.createElement("div");
    popup.className = "llm-help-popup";
    popup.innerHTML =
      "<p><strong>" + t("d_llmHelpTitle", "Private AI Chat") + "</strong></p>" +
      "<p>" +
      escapeHtml(
        t(
          "d_llmHelpBody",
          "Runs entirely on this device — nothing is sent over the internet, and it keeps working offline. First load downloads the small AI model (~140MB) once; it is then stored on this device.",
        ),
      ) +
      "</p>" +
      '<button class="llm-help-close">' + t("d_llmHelpOk", "Got it") + "</button>";
    popup.querySelector(".llm-help-close").addEventListener("click", () => popup.remove());
    container.appendChild(popup);
  });

  // Only show the "takes a few minutes" note while the model is not cached.
  isFirstLoad = !(await isModelCached());
  render();

  // Load the FAQ manifest in the background so the quick-question chips
  // appear as soon as they're fetched (they don't depend on the LLM engine).
  loadFaqManifest()
    .then(() => render())
    .catch((e) => console.warn("FAQ manifest unavailable:", e));
}
