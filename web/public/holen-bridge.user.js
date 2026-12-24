// ==UserScript==
// @name         HOLEN — Fast Browser Downloader Bridge
// @namespace    https://github.com/YashasVM/HOLEN
// @version      1.2.0
// @updateURL    https://holen.yash0.in/holen-bridge.user.js
// @downloadURL  https://holen.yash0.in/holen-bridge.user.js
// @description  100% serverless, on-device YouTube downloader bridge + centered inline YouTube popup for HOLEN.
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

  const VERSION = "1.2.0";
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

  /* ── Part 1: HOLEN Web App Bridge (works in full tab AND inline YouTube iframe) ── */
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

  /* ── Part 2: YouTube Centered Modal + Minimize-to-Pill (keeps downloads alive!) ── */
  function activateYouTubeInlinePopup() {
    if (window.top !== window.self) return;
    if (!/(^|\.)youtube\.com$/i.test(window.location.hostname)) return;

    const BTN_ID = "holen-yt-download-btn";
    const POPUP_ID = "holen-yt-inline-popup";
    const BACKDROP_ID = "holen-yt-backdrop";

    let isMinimized = false;

    function getHolenOrigin() {
      try {
        return GM_getValue("holenOrigin", DEFAULT_ORIGIN) || DEFAULT_ORIGIN;
      } catch {
        return DEFAULT_ORIGIN;
      }
    }

    function closePopup() {
      isMinimized = false;
      document.getElementById(POPUP_ID)?.remove();
      document.getElementById(BACKDROP_ID)?.remove();
    }

    function applyPopupLayout(panel, backdrop, frame, minBtn, titleEl) {
      if (isMinimized) {
        backdrop.style.display = "none";
        Object.assign(panel.style, {
          top: "auto",
          left: "auto",
          right: "20px",
          bottom: "20px",
          transform: "none",
          width: "260px",
          height: "46px",
          boxShadow: "4px 4px 0 #1a1714",
        });
        frame.style.display = "none";
        minBtn.textContent = "▢";
        minBtn.title = "Restore HOLEN";
        titleEl.textContent = "▼ HOLEN (minimized)";
      } else {
        backdrop.style.display = "block";
        Object.assign(panel.style, {
          top: "50%",
          left: "50%",
          right: "auto",
          bottom: "auto",
          transform: "translate(-50%, -50%)",
          width: "520px",
          height: "580px",
          boxShadow: "8px 8px 0 #1a1714",
        });
        frame.style.display = "block";
        minBtn.textContent = "—";
        minBtn.title = "Minimize (downloads keep running)";
        titleEl.textContent = "▼ HOLEN · PICK QUALITY";
      }
    }

    function openOrRestorePopup() {
      const existing = document.getElementById(POPUP_ID);
      if (existing) {
        if (isMinimized) {
          isMinimized = false;
          const backdrop = document.getElementById(BACKDROP_ID);
          const frame = existing.querySelector("iframe");
          const minBtn = existing.querySelector("[data-holen-min]");
          const titleEl = existing.querySelector("[data-holen-title]");
          if (backdrop && frame && minBtn && titleEl) {
            applyPopupLayout(existing, backdrop, frame, minBtn, titleEl);
          }
        } else {
          closePopup();
        }
        return;
      }

      isMinimized = false;
      const origin = getHolenOrigin();
      const target = new URL(origin);
      target.searchParams.set("embed", "1");
      target.searchParams.set("url", window.location.href);

      const backdrop = document.createElement("div");
      backdrop.id = BACKDROP_ID;
      Object.assign(backdrop.style, {
        position: "fixed",
        inset: "0",
        background: "rgba(15, 13, 11, 0.58)",
        zIndex: "2147483646",
      });

      const panel = document.createElement("div");
      panel.id = POPUP_ID;
      Object.assign(panel.style, {
        position: "fixed",
        maxWidth: "calc(100vw - 32px)",
        maxHeight: "calc(100vh - 48px)",
        zIndex: "2147483647",
        background: "#f5efe0",
        border: "3px solid #1a1714",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      });

      const bar = document.createElement("div");
      Object.assign(bar.style, {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "10px 14px",
        background: "#1a1714",
        color: "#fffbf0",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "13px",
        fontWeight: "900",
        letterSpacing: "0.06em",
        flexShrink: "0",
        userSelect: "none",
      });

      const titleEl = document.createElement("span");
      titleEl.setAttribute("data-holen-title", "1");
      titleEl.style.cursor = "pointer";

      const controls = document.createElement("div");
      Object.assign(controls.style, { display: "flex", alignItems: "center", gap: "8px" });

      const minBtn = document.createElement("button");
      minBtn.type = "button";
      minBtn.setAttribute("data-holen-min", "1");
      Object.assign(minBtn.style, {
        background: "#f0bc1e",
        color: "#1a1714",
        border: "1.5px solid #fffbf0",
        width: "26px",
        height: "26px",
        fontSize: "14px",
        fontWeight: "900",
        cursor: "pointer",
        lineHeight: "1",
      });

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.textContent = "✕";
      closeBtn.title = "Close HOLEN";
      Object.assign(closeBtn.style, {
        background: "#d42b20",
        color: "#fffbf0",
        border: "1.5px solid #fffbf0",
        width: "26px",
        height: "26px",
        fontSize: "13px",
        fontWeight: "900",
        cursor: "pointer",
        lineHeight: "1",
      });

      const frame = document.createElement("iframe");
      frame.src = target.toString();
      frame.title = "HOLEN Downloader";
      Object.assign(frame.style, {
        width: "100%",
        flex: "1",
        border: "none",
        background: "#f5efe0",
      });

      const toggleMinimize = () => {
        isMinimized = !isMinimized;
        applyPopupLayout(panel, backdrop, frame, minBtn, titleEl);
      };

      minBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleMinimize();
      });
      titleEl.addEventListener("click", () => {
        if (isMinimized) toggleMinimize();
      });
      // Clicking dark backdrop minimizes instead of killing active downloads
      backdrop.addEventListener("click", () => {
        if (!isMinimized) toggleMinimize();
      });
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        closePopup();
      });

      controls.appendChild(minBtn);
      controls.appendChild(closeBtn);
      bar.appendChild(titleEl);
      bar.appendChild(controls);
      panel.appendChild(bar);
      panel.appendChild(frame);

      applyPopupLayout(panel, backdrop, frame, minBtn, titleEl);
      document.body.appendChild(backdrop);
      document.body.appendChild(panel);
    }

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
        openOrRestorePopup();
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
