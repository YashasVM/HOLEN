// ==UserScript==
// @name         HOLEN — Fast Browser Downloader Bridge
// @namespace    https://github.com/YashasVM/HOLEN
// @version      1.1.0
// @updateURL    https://holen.yash0.in/holen-bridge.user.js
// @downloadURL  https://holen.yash0.in/holen-bridge.user.js
// @description  100% serverless, on-device YouTube downloader bridge + inline YouTube popup for HOLEN.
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
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
  "use strict";

  const VERSION = "1.1.0";
  const DEFAULT_ORIGIN = "https://holen.yash0.in";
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

  /* ── Part 1: HOLEN Web App Bridge (works in full tab AND inline YouTube iframe!) ── */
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
      // Only update saved origin when opened directly (top frame)
      if (window.top === window.self) {
        GM_setValue("holenOrigin", window.location.origin);
      }
    } catch {
      // Ignore storage errors
    }

    announceReady();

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

  /* ── Part 2: YouTube Inline "▼ HOLEN" Button + Floating Popup (NO redirect!) ── */
  function activateYouTubeInlinePopup() {
    if (window.top !== window.self) return;
    if (!/(^|\.)youtube\.com$/i.test(window.location.hostname)) return;

    const BTN_ID = "holen-yt-download-btn";
    const POPUP_ID = "holen-yt-inline-popup";

    function getHolenOrigin() {
      try {
        return GM_getValue("holenOrigin", DEFAULT_ORIGIN) || DEFAULT_ORIGIN;
      } catch {
        return DEFAULT_ORIGIN;
      }
    }

    function closePopup() {
      const existing = document.getElementById(POPUP_ID);
      if (existing) existing.remove();
    }

    function togglePopup() {
      const existing = document.getElementById(POPUP_ID);
      if (existing) {
        existing.remove();
        return;
      }

      const origin = getHolenOrigin();
      const target = new URL(origin);
      target.searchParams.set("embed", "1");
      target.searchParams.set("url", window.location.href);

      const panel = document.createElement("div");
      panel.id = POPUP_ID;
      Object.assign(panel.style, {
        position: "fixed",
        right: "20px",
        bottom: "20px",
        width: "372px",
        maxWidth: "calc(100vw - 28px)",
        height: "410px",
        maxHeight: "calc(100vh - 40px)",
        zIndex: "2147483647",
        background: "#f5efe0",
        border: "3px solid #1a1714",
        boxShadow: "6px 6px 0 #1a1714",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      });

      const bar = document.createElement("div");
      Object.assign(bar.style, {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "8px 12px",
        background: "#1a1714",
        color: "#fffbf0",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "13px",
        fontWeight: "900",
        letterSpacing: "0.06em",
        flexShrink: "0",
      });

      const title = document.createElement("span");
      title.textContent = "▼ HOLEN · PICK QUALITY";

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.textContent = "✕";
      closeBtn.title = "Close HOLEN";
      Object.assign(closeBtn.style, {
        background: "#d42b20",
        color: "#fffbf0",
        border: "1.5px solid #fffbf0",
        width: "24px",
        height: "24px",
        fontSize: "13px",
        fontWeight: "900",
        cursor: "pointer",
        lineHeight: "1",
      });
      closeBtn.addEventListener("click", closePopup);

      bar.appendChild(title);
      bar.appendChild(closeBtn);

      const frame = document.createElement("iframe");
      frame.src = target.toString();
      frame.title = "HOLEN Downloader";
      Object.assign(frame.style, {
        width: "100%",
        flex: "1",
        border: "none",
        background: "#f5efe0",
      });

      panel.appendChild(bar);
      panel.appendChild(frame);
      document.body.appendChild(panel);
    }

    // Allow iframe inside popup to request close
    pageWin.addEventListener("message", (event) => {
      if (event.data && event.data.source === "holen-embed" && event.data.type === "CLOSE") {
        closePopup();
      }
    });

    function buildButton() {
      const btn = document.createElement("button");
      btn.id = BTN_ID;
      btn.type = "button";
      btn.title = "Download right here with HOLEN";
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

      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        togglePopup();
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
    window.addEventListener("yt-navigate-finish", () => {
      closePopup();
      setTimeout(inject, 300);
    });
    setTimeout(inject, 800);
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        activateHolenApp();
        activateYouTubeInlinePopup();
      },
      { once: true }
    );
  } else {
    activateHolenApp();
    activateYouTubeInlinePopup();
  }
})();
