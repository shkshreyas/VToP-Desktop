/**
 * VToPCC injection script — runs before page scripts on every navigation.
 * Features:
 *  • Auto-login with saved credentials (Windows Credential Manager)
 *  • CAPTCHA retry (reloads up to 3× — VIT often skips CAPTCHA on reload)
 *  • Re-login when session expires or user is logged out
 *  • Wrong-password detection → credential update dialog
 *  • Ctrl+scroll / Ctrl+± / Ctrl+0 zoom
 *  • Floating AI assistant (Gemini Flash or OpenRouter free models)
 *    reads the current page and answers student questions
 */
(function () {
  "use strict";

  // ═══════════════════════════════════════════════════════════════════════════
  // 1.  UTILITIES
  // ═══════════════════════════════════════════════════════════════════════════

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function invoke(cmd, args) {
    // Wait up to 3 s for Tauri bridge to be ready (it's injected before page JS)
    for (let i = 0; i < 60; i++) {
      const fn_ =
        window.__TAURI__?.core?.invoke ??
        window.__TAURI_INTERNALS__?.invoke;
      if (fn_) return fn_(cmd, args ?? {});
      await sleep(50);
    }
    throw new Error("Tauri bridge not available");
  }

  /** Fill a form field in a way React/Vue frameworks also detect. */
  function fill(el, value) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    )?.set;
    setter?.call(el, value);
    el.value = value;
    ["input", "change", "keyup"].forEach((t) =>
      el.dispatchEvent(new Event(t, { bubbles: true }))
    );
  }

  const RETRY_KEY = "vtop_captcha_retries";
  const PENDING_CREDS_KEY = "vtop_pending_creds";

  // ═══════════════════════════════════════════════════════════════════════════
  // 2.  ZOOM  (Ctrl+scroll, Ctrl+±, Ctrl+0)
  // ═══════════════════════════════════════════════════════════════════════════

  let _zoom = 1.0;

  function applyZoom(level) {
    _zoom = Math.max(0.5, Math.min(2.5, level));
    document.documentElement.style.zoom = String(_zoom);
  }

  document.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      applyZoom(_zoom + (e.deltaY < 0 ? 0.1 : -0.1));
    },
    { passive: false }
  );

  document.addEventListener("keydown", (e) => {
    if (!e.ctrlKey) return;
    if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      applyZoom(_zoom + 0.1);
    } else if (e.key === "-") {
      e.preventDefault();
      applyZoom(_zoom - 0.1);
    } else if (e.key === "0") {
      e.preventDefault();
      applyZoom(1.0);
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 3.  AUTO-LOGIN STATE MACHINE
  // ═══════════════════════════════════════════════════════════════════════════

  async function run() {
    const url = location.href;

    if (url.includes("/vtop/open/page")) {
      await handlePortalHome();
    } else if (
      url.includes("/vtop/login") ||
      url.includes("prelogin") ||
      url.includes("/vtop/open/page")
    ) {
      await handleLoginPage();
    } else if (
      url.includes("vtopcc.vit.ac.in/vtop/") &&
      !url.includes("login")
    ) {
      await handlePortalPage();
    }
  }

  // ── 3a. Portal home → click Student ────────────────────────────────────────

  async function handlePortalHome() {
    await sleep(350);
    const form = document.getElementById("stdForm");
    if (form) { form.submit(); return; }
    const btn = [...document.querySelectorAll("button,a")].find((el) =>
      el.textContent.trim().toLowerCase().includes("student")
    );
    btn?.click();
  }

  // ── 3b. Login page ──────────────────────────────────────────────────────────

  async function handleLoginPage() {
    await sleep(300);

    // Detect wrong-password error on the page
    const errorEl = document.querySelector(
      ".alert-danger, .alert-error, [class*='error'], [class*='invalid']"
    );
    const errorText = errorEl?.textContent?.toLowerCase() ?? "";
    const isWrongPassword =
      errorText.includes("invalid") ||
      errorText.includes("incorrect") ||
      errorText.includes("failed") ||
      errorText.includes("wrong");

    if (isWrongPassword) {
      await showWrongPasswordDialog();
      return;
    }

    const creds = await invoke("get_credentials");
    if (!creds) {
      // First time — just set up capture listener
      setupCredentialCapture();
      return;
    }

    const uField = document.getElementById("username");
    const pField = document.getElementById("password");
    if (!uField || !pField) return;

    fill(uField, creds.username);
    fill(pField, creds.password);

    const captchaField = document.getElementById("captchaStr");
    const captchaVisible = captchaField && captchaField.offsetParent !== null;

    if (!captchaVisible) {
      sessionStorage.removeItem(RETRY_KEY);
      await sleep(200);
      document.getElementById("submitBtn")?.click();
      return;
    }

    // CAPTCHA retry loop (VIT often drops CAPTCHA after a reload)
    const retries = parseInt(sessionStorage.getItem(RETRY_KEY) ?? "0", 10);
    if (retries < 3) {
      sessionStorage.setItem(RETRY_KEY, String(retries + 1));
      await sleep(700);
      location.reload();
      return;
    }

    // 3 reloads failed → show manual overlay
    sessionStorage.removeItem(RETRY_KEY);
    showCaptchaOverlay(captchaField);
  }

  // ── 3c. Portal page — save creds + wire sign-out ───────────────────────────

  async function handlePortalPage() {
    const pending = sessionStorage.getItem(PENDING_CREDS_KEY);
    if (pending) {
      try {
        const { username, password } = JSON.parse(pending);
        if (username && password) {
          await invoke("save_credentials", { username, password });
        }
      } catch (_) {}
      sessionStorage.removeItem(PENDING_CREDS_KEY);
    }
    wireSignOut();
  }

  // ── 3d. Capture creds on first manual login ─────────────────────────────────

  function setupCredentialCapture() {
    const uField = document.getElementById("username");
    const pField = document.getElementById("password");
    const btn = document.getElementById("submitBtn");
    if (!uField || !pField || !btn) return;
    btn.addEventListener(
      "click",
      () => {
        const u = uField.value.trim();
        const p = pField.value;
        if (u && p) {
          sessionStorage.setItem(
            PENDING_CREDS_KEY,
            JSON.stringify({ username: u, password: p })
          );
        }
      },
      { once: true }
    );
  }

  // ── 3e. Wire sign-out button ────────────────────────────────────────────────

  function wireSignOut() {
    const observer = new MutationObserver(attachSignOut);
    observer.observe(document.body, { childList: true, subtree: true });
    attachSignOut();
  }

  function attachSignOut() {
    document
      .querySelectorAll("button[type=submit], button.btn-success, button.btn-danger")
      .forEach((btn) => {
        if (
          btn.textContent.toLowerCase().includes("sign out") &&
          !btn.dataset.vtopWired
        ) {
          btn.dataset.vtopWired = "1";
          btn.addEventListener("click", async () => {
            await invoke("clear_credentials");
          });
        }
      });
  }

  // ── 3f. Wrong-password dialog ───────────────────────────────────────────────

  async function showWrongPasswordDialog() {
    const creds = await invoke("get_credentials");
    if (!creds) return; // no saved creds, nothing to update

    const overlay = mkOverlay("vtop-wrong-pw");
    overlay.innerHTML = `
      <div style="
        background:#fff; border-radius:14px; padding:28px 32px;
        width:360px; box-shadow:0 8px 40px rgba(0,0,0,.28);
        text-align:center; font-family:system-ui,sans-serif;
      ">
        <div style="font-size:2rem;margin-bottom:8px">🔑</div>
        <h3 style="margin:0 0 6px;color:#c62828;font-size:17px">Wrong password</h3>
        <p style="margin:0 0 18px;color:#666;font-size:13px">
          Update your saved password to re-login automatically.
        </p>
        <input id="vtop-wp-user" type="text" readonly value="${escHtml(creds.username)}"
          style="${inputStyle()} background:#f5f5f5; margin-bottom:10px;">
        <input id="vtop-wp-pass" type="password" placeholder="New password"
          style="${inputStyle()} margin-bottom:18px;" autocomplete="new-password">
        <div style="display:flex;gap:10px">
          <button id="vtop-wp-cancel" style="${btnStyle("#757575")}">Login manually</button>
          <button id="vtop-wp-save"   style="${btnStyle("#1976d2")}">Save & Retry</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const passEl = overlay.querySelector("#vtop-wp-pass");
    passEl.focus();

    overlay.querySelector("#vtop-wp-cancel").onclick = () => overlay.remove();

    overlay.querySelector("#vtop-wp-save").onclick = async () => {
      const newPass = passEl.value.trim();
      if (!newPass) return;
      overlay.remove();
      await invoke("save_credentials", {
        username: creds.username,
        password: newPass,
      });
      // Re-fill and try
      const uF = document.getElementById("username");
      const pF = document.getElementById("password");
      if (uF && pF) {
        fill(uF, creds.username);
        fill(pF, newPass);
        await sleep(200);
        document.getElementById("submitBtn")?.click();
      }
    };

    passEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter")
        overlay.querySelector("#vtop-wp-save").click();
    });
  }

  // ── 3g. CAPTCHA overlay (fallback after 3 retries) ─────────────────────────

  function showCaptchaOverlay(captchaField) {
    const img =
      document.querySelector("img.form-control.img-fluid") ||
      document.querySelector("img[src*='captcha']") ||
      document.querySelector("img[src^='data:image']");

    const overlay = mkOverlay("vtop-captcha");
    overlay.innerHTML = `
      <div style="
        background:#fff; border-radius:14px; padding:28px 32px;
        width:340px; box-shadow:0 8px 32px rgba(0,0,0,.25);
        text-align:center; font-family:system-ui,sans-serif;
      ">
        <p style="font-size:15px;color:#444;margin:0 0 14px">
          CAPTCHA required — enter it and press <strong>Enter</strong>
        </p>
        ${img ? `<img src="${img.src}" style="max-width:100%;border-radius:6px;border:1px solid #ddd;margin-bottom:14px">` : ""}
        <input id="vtop-captcha-input" type="text" autocomplete="off"
          placeholder="CAPTCHA" autofocus
          style="${inputStyle()} letter-spacing:4px;font-size:18px;font-weight:700;">
        <p style="font-size:11px;color:#aaa;margin:10px 0 0">
          VIT's CAPTCHA persisted after 3 auto-retries.
        </p>
      </div>
    `;
    document.body.appendChild(overlay);

    const inp = overlay.querySelector("#vtop-captcha-input");
    inp.focus();

    function submit() {
      const v = inp.value.trim();
      if (!v) return;
      captchaField.value = v;
      ["input", "change"].forEach((t) =>
        captchaField.dispatchEvent(new Event(t, { bubbles: true }))
      );
      overlay.remove();
      setTimeout(() => document.getElementById("submitBtn")?.click(), 150);
    }

    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4.  AI ASSISTANT PANEL
  // ═══════════════════════════════════════════════════════════════════════════

  function initAIPanel() {
    if (document.getElementById("vtop-ai-host")) return;

    // Host element — uses Shadow DOM so portal CSS can't bleed in
    const host = document.createElement("div");
    host.id = "vtop-ai-host";
    Object.assign(host.style, {
      position: "fixed",
      bottom: "24px",
      right: "24px",
      zIndex: "2147483647",
      fontFamily: "system-ui,sans-serif",
    });
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = AI_PANEL_HTML;

    const btn = shadow.getElementById("vtop-ai-btn");
    const panel = shadow.getElementById("vtop-ai-panel");
    const closeBtn = shadow.getElementById("vtop-ai-close");
    const sendBtn = shadow.getElementById("vtop-ai-send");
    const input = shadow.getElementById("vtop-ai-input");
    const msgs = shadow.getElementById("vtop-ai-msgs");
    const setupView = shadow.getElementById("vtop-ai-setup");
    const chatView = shadow.getElementById("vtop-ai-chat");
    const keyInput = shadow.getElementById("vtop-ai-key");
    const providerSelect = shadow.getElementById("vtop-ai-provider");
    const saveKeyBtn = shadow.getElementById("vtop-ai-save-key");
    const changeKeyBtn = shadow.getElementById("vtop-ai-change-key");
    const contextBadge = shadow.getElementById("vtop-ai-ctx");

    let isOpen = false;
    let aiReady = false;

    // Toggle panel
    btn.addEventListener("click", async () => {
      isOpen = !isOpen;
      panel.style.display = isOpen ? "flex" : "none";
      btn.textContent = isOpen ? "✕" : "✦";
      if (isOpen) {
        // Check if we have an API key
        const apiData = await invoke("get_api_key").catch(() => null);
        if (apiData) {
          showChat();
          input.focus();
        } else {
          showSetup();
        }
      }
    });

    closeBtn.addEventListener("click", () => {
      isOpen = false;
      panel.style.display = "none";
      btn.textContent = "✦";
    });

    // Save API key
    saveKeyBtn.addEventListener("click", async () => {
      const key = keyInput.value.trim();
      const provider = providerSelect.value;
      if (!key) return;
      const ok = await invoke("save_api_key", { provider, key });
      if (ok) {
        showChat();
        aiReady = true;
        input.focus();
      }
    });

    keyInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") saveKeyBtn.click();
    });

    // Change key
    changeKeyBtn.addEventListener("click", showSetup);

    // Send message
    async function sendMessage() {
      const q = input.value.trim();
      if (!q || sendBtn.disabled) return;

      appendMsg("user", q);
      input.value = "";
      sendBtn.disabled = true;
      input.disabled = true;

      // Show typing indicator
      const typingId = "vtop-typing-" + Date.now();
      appendMsg("ai", "…", typingId);
      contextBadge.textContent = "Reading page…";

      try {
        const apiData = await invoke("get_api_key");
        if (!apiData) { showSetup(); return; }

        const pageData = extractPageData();
        contextBadge.textContent =
          pageData.length > 0
            ? `📄 ${document.title.slice(0, 30)}`
            : "No page data";

        const reply = await invoke("ask_ai", {
          apiKey: apiData.key,
          provider: apiData.provider,
          model: "",
          pageContent: pageData,
          question: q,
        });

        shadow.getElementById(typingId)?.remove();
        appendMsg("ai", reply);
      } catch (err) {
        shadow.getElementById(typingId)?.remove();
        appendMsg(
          "error",
          "Error: " + (err?.message ?? String(err))
        );
      } finally {
        sendBtn.disabled = false;
        input.disabled = false;
        input.focus();
        contextBadge.textContent = "Ready";
      }
    }

    sendBtn.addEventListener("click", sendMessage);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    // Helpers
    function showSetup() {
      setupView.style.display = "flex";
      chatView.style.display = "none";
      keyInput.focus();
    }

    function showChat() {
      setupView.style.display = "none";
      chatView.style.display = "flex";
      contextBadge.textContent = "Ready";
    }

    function appendMsg(role, text, id) {
      const d = document.createElement("div");
      if (id) d.id = id;
      d.className = "msg msg-" + role;
      d.innerHTML = simpleMarkdown(text);
      msgs.appendChild(d);
      msgs.scrollTop = msgs.scrollHeight;
    }
  }

  // ── Page data extraction ────────────────────────────────────────────────────

  function extractPageData() {
    const parts = [];

    // Page title / heading
    const h1 = document.querySelector("h1,h2,.page-title,.card-title");
    if (h1) parts.push("Page: " + h1.textContent.trim());

    // All tables → text
    document.querySelectorAll("table").forEach((tbl) => {
      const rows = [...tbl.querySelectorAll("tr")].map((tr) =>
        [...tr.querySelectorAll("th,td")]
          .map((c) => c.textContent.trim().replace(/\s+/g, " "))
          .filter(Boolean)
          .join(" | ")
      );
      if (rows.length > 0) parts.push(rows.join("\n"));
    });

    // Key-value pairs in definition lists / label-value pairs
    document.querySelectorAll("dl, .row").forEach((el) => {
      const text = el.textContent.trim().replace(/\s+/g, " ");
      if (text.length > 10 && text.length < 300) parts.push(text);
    });

    // Alert / info boxes
    document.querySelectorAll(".alert,.notice,.info-box").forEach((el) => {
      parts.push(el.textContent.trim().replace(/\s+/g, " "));
    });

    return parts.join("\n\n").slice(0, 7000);
  }

  // ── Very small markdown renderer ────────────────────────────────────────────

  function simpleMarkdown(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>")
      .replace(/`(.+?)`/g, "<code>$1</code>")
      .replace(/^#{1,3} (.+)$/gm, "<b>$1</b>")
      .replace(/^[-•] (.+)$/gm, "• $1")
      .replace(/\n/g, "<br>");
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5.  AI PANEL HTML (injected into Shadow DOM)
  // ═══════════════════════════════════════════════════════════════════════════

  const AI_PANEL_HTML = `
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  #vtop-ai-btn {
    width: 52px; height: 52px; border-radius: 50%;
    background: linear-gradient(135deg, #1976d2, #6a1b9a);
    border: none; color: #fff; font-size: 22px;
    cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,.3);
    transition: transform .2s, box-shadow .2s;
    display: flex; align-items: center; justify-content: center;
    user-select: none;
  }
  #vtop-ai-btn:hover { transform: scale(1.1); box-shadow: 0 6px 24px rgba(0,0,0,.35); }

  #vtop-ai-panel {
    display: none; flex-direction: column;
    position: absolute; bottom: 64px; right: 0;
    width: 360px; height: 520px;
    background: #fff; border-radius: 16px;
    box-shadow: 0 12px 48px rgba(0,0,0,.28);
    overflow: hidden; animation: vtop-slide-up .25s ease;
  }
  @keyframes vtop-slide-up {
    from { opacity:0; transform: translateY(20px); }
    to   { opacity:1; transform: translateY(0); }
  }

  .ai-header {
    background: linear-gradient(135deg, #1976d2, #6a1b9a);
    color: #fff; padding: 14px 16px;
    display: flex; align-items: center; justify-content: space-between;
    flex-shrink: 0;
  }
  .ai-header-title { font-size: 15px; font-weight: 700; letter-spacing: .3px; }
  .ai-ctx { font-size: 11px; opacity: .8; }
  #vtop-ai-close {
    background: none; border: none; color: #fff; font-size: 18px;
    cursor: pointer; padding: 2px 6px; border-radius: 6px;
    opacity: .8; transition: opacity .15s;
  }
  #vtop-ai-close:hover { opacity: 1; }

  /* Setup view */
  #vtop-ai-setup {
    flex-direction: column; align-items: center; justify-content: center;
    padding: 24px; gap: 12px; flex: 1;
  }
  .setup-title { font-size: 16px; font-weight: 700; color: #1976d2; }
  .setup-note {
    font-size: 12px; color: #777; text-align: center; line-height: 1.5;
  }
  .setup-note a { color: #1976d2; }
  select, .ai-text-input {
    width: 100%; padding: 10px 12px; border: 1.5px solid #ddd;
    border-radius: 8px; font-size: 14px; outline: none;
    transition: border-color .15s;
  }
  select:focus, .ai-text-input:focus { border-color: #1976d2; }
  .ai-btn-primary {
    width: 100%; padding: 11px; border-radius: 8px; border: none;
    background: linear-gradient(135deg, #1976d2, #6a1b9a);
    color: #fff; font-size: 14px; font-weight: 700;
    cursor: pointer; transition: opacity .15s;
  }
  .ai-btn-primary:hover { opacity: .9; }

  /* Chat view */
  #vtop-ai-chat {
    flex-direction: column; flex: 1; overflow: hidden;
  }
  #vtop-ai-msgs {
    flex: 1; overflow-y: auto; padding: 14px 12px;
    display: flex; flex-direction: column; gap: 10px;
  }
  #vtop-ai-msgs::-webkit-scrollbar { width: 4px; }
  #vtop-ai-msgs::-webkit-scrollbar-thumb { background: #ddd; border-radius: 4px; }

  .msg {
    max-width: 85%; padding: 9px 12px; border-radius: 12px;
    font-size: 13px; line-height: 1.5; word-break: break-word;
  }
  .msg-user {
    align-self: flex-end;
    background: linear-gradient(135deg, #1976d2, #6a1b9a);
    color: #fff; border-bottom-right-radius: 4px;
  }
  .msg-ai {
    align-self: flex-start;
    background: #f3f4f6; color: #222;
    border-bottom-left-radius: 4px;
  }
  .msg-ai code {
    background: #e8eaf6; padding: 1px 5px; border-radius: 4px;
    font-family: monospace; font-size: 12px;
  }
  .msg-error {
    align-self: flex-start;
    background: #fce4ec; color: #c62828;
    border-radius: 10px;
  }
  .chat-footer {
    border-top: 1px solid #eee; padding: 10px 12px;
    display: flex; gap: 8px; align-items: flex-end; flex-shrink: 0;
  }
  #vtop-ai-input {
    flex: 1; padding: 9px 11px; border: 1.5px solid #ddd;
    border-radius: 10px; font-size: 13px; resize: none;
    font-family: inherit; outline: none; max-height: 80px;
    transition: border-color .15s;
  }
  #vtop-ai-input:focus { border-color: #1976d2; }
  #vtop-ai-send {
    width: 38px; height: 38px; border-radius: 50%; border: none;
    background: linear-gradient(135deg, #1976d2, #6a1b9a);
    color: #fff; font-size: 17px; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0; transition: opacity .15s;
  }
  #vtop-ai-send:disabled { opacity: .4; cursor: default; }
  .chat-footer-row {
    display: flex; justify-content: space-between; align-items: center;
    padding: 0 12px 8px; flex-shrink: 0;
  }
  #vtop-ai-change-key {
    font-size: 11px; color: #1976d2; background: none; border: none;
    cursor: pointer; text-decoration: underline;
  }
</style>

<!-- FAB toggle -->
<button id="vtop-ai-btn" title="AI Assistant">✦</button>

<!-- Panel -->
<div id="vtop-ai-panel">
  <!-- Header -->
  <div class="ai-header">
    <div>
      <div class="ai-header-title">✦ AI Assistant</div>
      <div class="ai-ctx" id="vtop-ai-ctx">Ready</div>
    </div>
    <button id="vtop-ai-close">✕</button>
  </div>

  <!-- Setup view: enter API key -->
  <div id="vtop-ai-setup" style="display:flex; flex-direction:column;">
    <div class="setup-title">Set up AI Assistant</div>
    <p class="setup-note">
      Free API key needed. Get a free Gemini key at
      <a href="#" onclick="return false">aistudio.google.com/app/apikey</a>
      — or a free OpenRouter key at openrouter.ai
    </p>
    <select id="vtop-ai-provider" class="ai-text-input">
      <option value="gemini">Gemini Flash (Google — Free tier)</option>
      <option value="openrouter">OpenRouter (Free models)</option>
    </select>
    <input id="vtop-ai-key" type="password" class="ai-text-input"
      placeholder="Paste API key here…">
    <button id="vtop-ai-save-key" class="ai-btn-primary">Save & Start</button>
    <p class="setup-note" style="margin-top:4px">
      Key is stored encrypted in Windows Credential Manager — never sent anywhere except the AI provider.
    </p>
  </div>

  <!-- Chat view -->
  <div id="vtop-ai-chat" style="display:none; flex-direction:column; flex:1; overflow:hidden;">
    <div id="vtop-ai-msgs">
      <div class="msg msg-ai">
        👋 Hi! I can answer questions about your grades, attendance, timetable, and other info on the current page. Ask me anything!
      </div>
    </div>
    <div class="chat-footer-row">
      <span style="font-size:11px;color:#aaa">Reads this page's data</span>
      <button id="vtop-ai-change-key">Change API key</button>
    </div>
    <div class="chat-footer">
      <textarea id="vtop-ai-input" rows="1"
        placeholder="Ask about your grades, attendance…"></textarea>
      <button id="vtop-ai-send">➤</button>
    </div>
  </div>
</div>
`;

  // ═══════════════════════════════════════════════════════════════════════════
  // 6.  SHARED UI HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  function mkOverlay(id) {
    const existing = document.getElementById(id);
    if (existing) existing.remove();
    const d = document.createElement("div");
    d.id = id;
    Object.assign(d.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(0,0,0,.55)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "2147483646",
    });
    return d;
  }

  function inputStyle() {
    return `
      width:100%; padding:10px 12px; font-size:14px; outline:none;
      border:1.5px solid #1976d2; border-radius:8px;
      font-family:system-ui,sans-serif; display:block;
    `;
  }

  function btnStyle(bg) {
    return `
      flex:1; padding:11px; border:none; border-radius:8px;
      background:${bg}; color:#fff; font-size:13px; font-weight:700;
      cursor:pointer; font-family:system-ui,sans-serif;
    `;
  }

  function escHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7.  BOOTSTRAP
  // ═══════════════════════════════════════════════════════════════════════════

  // Zoom persists across navigations (CSS zoom is reset on each page load,
  // so we save to sessionStorage)
  const savedZoom = parseFloat(sessionStorage.getItem("vtop_zoom") ?? "1");
  if (savedZoom !== 1) applyZoom(savedZoom);
  document.addEventListener("wheel", () => {
    sessionStorage.setItem("vtop_zoom", String(_zoom));
  }, { passive: true });

  // Run state machine
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { run(); initAIPanel(); });
  } else {
    run();
    initAIPanel();
  }

  // SPA / hash navigation re-trigger
  let _lastHref = location.href;
  setInterval(() => {
    if (location.href !== _lastHref) {
      _lastHref = location.href;
      run();
      initAIPanel();
    }
  }, 600);
})();
