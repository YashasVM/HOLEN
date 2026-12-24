// ==UserScript==
// @name         HOLEN — Fast Browser Downloader Bridge
// @namespace    https://github.com/YashasVM/HOLEN
// @version      1.0.2
// @updateURL    https://holen.yash0.in/holen-bridge.user.js
// @downloadURL  https://holen.yash0.in/holen-bridge.user.js
// @description  100% serverless, on-device YouTube downloader bridge for HOLEN. Full-speed direct browser downloads with zero backend.
// @author       YashasVM
// @match        https://*/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @connect      youtube.com
// @connect      www.youtube.com
// @connect      m.youtube.com
// @connect      youtu.be
// @connect      googlevideo.com
// @connect      ytimg.com
// @connect      i.ytimg.com
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_openInTab
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
  "use strict";

  const VERSION = "1.0.2";
  const pageWin = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const ALLOWED_HOST_PATTERNS = [
    /^([a-z0-9-]+\.)?youtube\.com$/i,
    /^youtu\.be$/i,
    /^[a-z0-9-]+\.googlevideo\.com$/i,
    /^([a-z0-9-]+\.)?ytimg\.com$/i,
  ];

  function isAllowedMediaUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== "https:") return false;
      return ALLOWED_HOST_PATTERNS.some((re) => re.test(u.hostname));
    } catch {
      return false;
    }
  }

  function gmRequest(options) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: options.method || "GET",
        url: options.url,
        headers: options.headers || {},
        data: options.body,
        responseType: options.responseType || "text",
        anonymous: true,
        timeout: options.timeout || 25000,
        onload: (res) => resolve(res),
        onerror: (err) => reject(new Error(err?.error || err?.statusText || "Network error")),
        onabort: () => reject(new Error("Request aborted by browser")),
        ontimeout: () => reject(new Error("Request timed out")),
      });
    });
  }

  function postToPage(payload, transfer) {
    try {
      if (transfer && transfer.length) {
        pageWin.postMessage(payload, window.location.origin, transfer);
      } else {
        pageWin.postMessage(payload, window.location.origin);
      }
    } catch {
      window.postMessage(payload, window.location.origin);
    }
  }

  /* ── Part 1: HOLEN Web App Bridge ─────────────────────────────── */
  function isHolenPage() {
    const meta = document.querySelector('meta[name="holen-app"]');
    return meta && meta.getAttribute("content") === "serverless-v1";
  }

  function announceReady() {
    document.documentElement.dataset.holenBridge = "userscript";
    document.documentElement.dataset.holenBridgeVersion = VERSION;
    document.documentElement.dataset.holenDirectFetch = "0";
    postToPage({
      source: "holen-bridge",
      type: "READY",
      mode: "userscript",
      version: VERSION,
      directFetch: false,
    });
  }

  function activateHolenApp() {
    if (!isHolenPage()) return;

    try {
      GM_setValue("holenOrigin", window.location.origin);
    } catch {
      // Ignore storage errors
    }

    announceReady();

    // Listen on pageWin so Tampermonkey/Violentmonkey sandbox proxy mismatch never drops messages
    pageWin.addEventListener("message", async (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== pageWin && event.source !== window) return;
      const msg = event.data;
      if (!msg || msg.source !== "holen-app") return;

      if (msg.type === "PING") {
        announceReady();
        return;
      }

      if (msg.type === "FETCH_JSON") {
        if (!isAllowedMediaUrl(msg.url)) {
          postToPage({ source: "holen-bridge", id: msg.id, ok: false, status: 403, error: "Blocked host" });
          return;
        }
        try {
          const res = await gmRequest({
            method: msg.method || "GET",
            url: msg.url,
            headers: msg.headers || {},
            body: msg.body ? (typeof msg.body === "string" ? msg.body : JSON.stringify(msg.body)) : undefined,
            responseType: "text",
            timeout: 20000,
          });
          let data = null;
          try {
            data = JSON.parse(res.responseText);
          } catch {
            data = res.responseText;
          }
          postToPage({
            source: "holen-bridge",
            id: msg.id,
            ok: res.status >= 200 && res.status < 300,
            status: res.status,
            data,
          });
        } catch (err) {
          postToPage({
            source: "holen-bridge",
            id: msg.id,
            ok: false,
            status: 0,
            error: String(err.message || err),
          });
        }
        return;
      }

      if (msg.type === "FETCH_BYTES") {
        if (!isAllowedMediaUrl(msg.url)) {
          postToPage({ source: "holen-bridge", id: msg.id, ok: false, status: 403, error: "Blocked host" });
          return;
        }
        try {
          const res = await gmRequest({
            method: "GET",
            url: msg.url,
            headers: msg.headers || {},
            responseType: "arraybuffer",
            timeout: 60000,
          });
          if (res.status < 200 || res.status >= 300) {
            postToPage({
              source: "holen-bridge",
              id: msg.id,
              ok: false,
              status: res.status,
              error: `HTTP ${res.status}`,
            });
            return;
          }
          const raw = res.response;
          const copy = new Uint8Array(raw.byteLength);
          copy.set(new Uint8Array(raw));
          const buffer = copy.buffer;
          postToPage(
            {
              source: "holen-bridge",
              id: msg.id,
              ok: true,
              status: res.status,
              buffer,
            },
            [buffer]
          );
        } catch (err) {
          postToPage({
            source: "holen-bridge",
            id: msg.id,
            ok: false,
            status: 0,
            error: String(err.message || err),
          });
        }
      }
    });
  }

  /* ── Part 2: YouTube "▼ HOLEN" 1-Click Button ─────────────────── */
  function activateYouTubeButton() {
    if (!/(^|\.)youtube\.com$/i.test(window.location.hostname)) return;
    const BTN_ID = "holen-yt-download-btn";

    function buildButton() {
      const btn = document.createElement("button");
      btn.id = BTN_ID;
      btn.type = "button";
      btn.title = "Download with HOLEN";
      btn.textContent = "▼ HOLEN";
      Object.assign(btn.style, {
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        height: "36px",
        padding: "0 14px",
        marginLeft: "8px",
        background: "#d42b20",
        color: "#fffbf0",
        border: "2px solid #1a1714",
        boxShadow: "3px 3px 0 #1a1714",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "13px",
        fontWeight: "800",
        letterSpacing: "0.06em",
        cursor: "pointer",
        flexShrink: "0",
      });

      btn.addEventListener("click", () => {
        const origin = GM_getValue("holenOrigin", "");
        if (!origin) {
          alert("Open your HOLEN website once so the plugin remembers its URL.");
          return;
        }
        const target = new URL(origin);
        target.searchParams.set("url", window.location.href);
        target.searchParams.set("auto", "1");
        if (typeof GM_openInTab === "function") {
          GM_openInTab(target.toString(), { active: true });
        } else {
          window.open(target.toString(), "_blank", "noopener");
        }
      });
      return btn;
    }

    function inject() {
      if (!/\/(watch|shorts)/.test(window.location.pathname)) return;
      if (document.getElementById(BTN_ID)) return;
      const target =
        document.querySelector("ytd-watch-metadata #actions #top-level-buttons-computed") ||
        document.querySelector("#actions-inner #top-level-buttons-computed") ||
        document.querySelector("ytd-reel-video-renderer[is-active] #actions");
      if (target) target.appendChild(buildButton());
    }

    const observer = new MutationObserver(() => inject());
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("yt-navigate-finish", () => setTimeout(inject, 300));
    setTimeout(inject, 800);
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        activateHolenApp();
        activateYouTubeButton();
      },
      { once: true }
    );
  } else {
    activateHolenApp();
    activateYouTubeButton();
  }
})();
