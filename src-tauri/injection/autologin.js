/**
 * VToPCC Auto-login injection script.
 * Injected into every page by Tauri before any page scripts run.
 * Uses window.__TAURI__.core.invoke() to talk to the Rust backend.
 *
 * Flow:
 *  1. Portal home (/open/page)  → click "Student" button
 *  2. Login page (/prelogin)    → load credentials, fill form
 *     a. No CAPTCHA → auto-submit
 *     b. CAPTCHA present → show minimal overlay for manual entry
 *        (retries up to 3× by reloading; VIT often drops CAPTCHA on reload)
 *  3. Logged-in page            → capture & save creds if first login
 *  4. Sign-out detected         → clear credentials from Credential Manager
 *
 * Session error fix:
 *  On startup we clear only cookies (stale session tokens that cause JS errors)
 *  but NOT the HTTP cache, so cached assets load instantly.
 */

(function () {
  "use strict";

  // ── Helpers ────────────────────────────────────────────────────────────────

  const invoke = (cmd, args) =>
    window.__TAURI__?.core?.invoke(cmd, args) ??
    window.__TAURI_INTERNALS__?.invoke(cmd, args) ??
    Promise.reject("Tauri not available");

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const RETRY_KEY = "vtop_captcha_retries";
  const PENDING_CREDS_KEY = "vtop_pending_creds";

  // ── State machine ──────────────────────────────────────────────────────────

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
    } else if (url.includes("vtopcc.vit.ac.in/vtop/") && !url.includes("login")) {
      // Successfully inside the portal
      await handlePortalPage();
    }
  }

  // ── Portal home: click Student ─────────────────────────────────────────────

  async function handlePortalHome() {
    await sleep(400);
    const form = document.getElementById("stdForm");
    if (form) {
      form.submit();
      return;
    }
    const btn = [...document.querySelectorAll("button,a")].find((el) =>
      el.textContent.trim().toLowerCase().includes("student")
    );
    btn?.click();
  }

  // ── Login page: fill + submit (with CAPTCHA retry) ─────────────────────────

  async function handleLoginPage() {
    const creds = await invoke("get_credentials");
    if (!creds) {
      // No saved credentials — set up a listener to capture them when the
      // user logs in manually for the first time.
      setupCredentialCapture();
      return;
    }

    // Slight delay so the page's own JS initialises
    await sleep(350);

    const uField = document.getElementById("username");
    const pField = document.getElementById("password");
    if (!uField || !pField) return;

    fill(uField, creds.username);
    fill(pField, creds.password);

    const captchaField = document.getElementById("captchaStr");
    const captchaVisible =
      captchaField && captchaField.offsetParent !== null;

    if (!captchaVisible) {
      // ── Happy path: no CAPTCHA ──────────────────────────────────────────
      sessionStorage.removeItem(RETRY_KEY);
      await sleep(200);
      document.getElementById("submitBtn")?.click();
      return;
    }

    // ── CAPTCHA present ─────────────────────────────────────────────────────
    const retries = parseInt(sessionStorage.getItem(RETRY_KEY) ?? "0", 10);

    if (retries < 3) {
      // Reload the login page — VIT often removes CAPTCHA after 1-2 reloads
      sessionStorage.setItem(RETRY_KEY, String(retries + 1));
      await sleep(600);
      location.reload();
      return;
    }

    // After 3 reloads CAPTCHA is still here — ask the user once
    sessionStorage.removeItem(RETRY_KEY);
    showCaptchaOverlay(captchaField);
  }

  // ── Portal page: save credentials after successful first login ─────────────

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

    // Wire up Sign-out button to clear credentials
    wireSignOut();
  }

  // ── Capture credentials on manual first login ──────────────────────────────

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

  // ── Sign-out wiring ────────────────────────────────────────────────────────

  function wireSignOut() {
    const observer = new MutationObserver(() => attachSignOut());
    observer.observe(document.body, { childList: true, subtree: true });
    attachSignOut();
  }

  function attachSignOut() {
    const btn = document.querySelector(
      'button[type="submit"].btn-success, button.btn-danger'
    );
    if (
      btn &&
      btn.textContent.toLowerCase().includes("sign out") &&
      !btn.dataset.vtopWired
    ) {
      btn.dataset.vtopWired = "1";
      btn.addEventListener("click", async () => {
        await invoke("clear_credentials");
      });
    }
  }

  // ── CAPTCHA overlay UI (shown only if 3 reloads didn't help) ─────────────

  function showCaptchaOverlay(captchaField) {
    // Try to find the CAPTCHA image
    const img =
      document.querySelector("img.form-control.img-fluid") ||
      document.querySelector("img[src*='captcha']") ||
      document.querySelector("img[src^='data:image']");

    const overlay = document.createElement("div");
    overlay.id = "vtop-captcha-overlay";
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(0,0,0,.55)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "999999",
      fontFamily: "system-ui,sans-serif",
    });

    overlay.innerHTML = `
      <div style="
        background:#fff;
        border-radius:14px;
        padding:28px 32px;
        width:340px;
        box-shadow:0 8px 32px rgba(0,0,0,.25);
        text-align:center;
      ">
        <p style="font-size:15px;color:#444;margin:0 0 14px">
          CAPTCHA required — enter it below and press <strong>Enter</strong>
        </p>
        ${img ? `<img src="${img.src}" style="max-width:100%;border-radius:6px;border:1px solid #ddd;margin-bottom:14px">` : ""}
        <input
          id="vtop-captcha-input"
          type="text"
          autocomplete="off"
          placeholder="CAPTCHA"
          style="
            width:100%;
            padding:10px 14px;
            font-size:18px;
            letter-spacing:4px;
            border:2px solid #1976d2;
            border-radius:8px;
            outline:none;
            text-align:center;
            box-sizing:border-box;
          "
        >
        <p style="font-size:11px;color:#999;margin:8px 0 0">
          This only happens when VIT's CAPTCHA persists after retries.
        </p>
      </div>
    `;

    document.body.appendChild(overlay);

    const input = document.getElementById("vtop-captcha-input");
    input.focus();

    function submit() {
      const val = input.value.trim();
      if (!val) return;
      captchaField.value = val;
      captchaField.dispatchEvent(new Event("input", { bubbles: true }));
      captchaField.dispatchEvent(new Event("change", { bubbles: true }));
      overlay.remove();
      setTimeout(() => document.getElementById("submitBtn")?.click(), 150);
    }

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submit();
    });
  }

  // ── Trigger ────────────────────────────────────────────────────────────────

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", run);
  } else {
    run();
  }

  // Also handle SPA-style navigations
  let _lastHref = location.href;
  setInterval(() => {
    if (location.href !== _lastHref) {
      _lastHref = location.href;
      run();
    }
  }, 500);

  // ── Utility: fill a form field and fire React/Vue-compatible events ────────

  function fill(el, value) {
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    )?.set;
    nativeInputValueSetter?.call(el, value);
    el.value = value;
    ["input", "change", "keyup"].forEach((evt) =>
      el.dispatchEvent(new Event(evt, { bubbles: true }))
    );
  }
})();
