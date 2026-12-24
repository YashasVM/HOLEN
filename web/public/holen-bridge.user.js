// ==UserScript==
// @name         HOLEN — Fast Browser Downloader Bridge
// @namespace    https://github.com/YashasVM/HOLEN
// @version      1.5.0
// @updateURL    https://holen.yash0.in/holen-bridge.user.js
// @downloadURL  https://holen.yash0.in/holen-bridge.user.js
// @description  100% serverless, on-device YouTube downloader bridge + resizable inline YouTube popup, minimize tab, auto-hide & live update alerts.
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
// @connect      holen.yash0.in
// @connect      holen-web.yvm.workers.dev
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
  "use strict";

  const VERSION = "1.5.0";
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

  /* ── Part 1: HOLEN Web App Bridge (full tab + inline YouTube iframe) ── */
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
    } catch {}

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

  /* ── Part 2: YouTube Centered Resizable Modal + Minimize Tab + Auto-Hide Toast + Update Popup ── */
  function activateYouTubeInlinePopup() {
    if (window.top !== window.self) return;
    if (!/(^|\.)youtube\.com$/i.test(window.location.hostname)) return;

    const BTN_ID = "holen-yt-download-btn";
    const POPUP_ID = "holen-yt-inline-popup";
    const BACKDROP_ID = "holen-yt-backdrop";
    const TOAST_ID = "holen-yt-progress-toast";
    const MINI_ID = "holen-yt-mini-tab";
    const UPDATE_ID = "holen-yt-update-toast";
    const UPDATE_CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000; // 3 hours

    let isDownloadActive = false;
    let isModalVisible = false;
    let isMinimizedIdle = false;
    let currentVideoUrl = "";
    let activeJobId = "";
    let toastHideTimer = null;
    let toastRemoveTimer = null;
    const autoClosedJobIds = new Set();

    function getHolenOrigin() {
      try {
        return GM_getValue("holenOrigin", DEFAULT_ORIGIN) || DEFAULT_ORIGIN;
      } catch {
        return DEFAULT_ORIGIN;
      }
    }

    function compareVersions(a, b) {
      const pa = String(a || "0").split(".").map((n) => parseInt(n, 10) || 0);
      const pb = String(b || "0").split(".").map((n) => parseInt(n, 10) || 0);
      for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const diff = (pa[i] || 0) - (pb[i] || 0);
        if (diff !== 0) return diff;
      }
      return 0;
    }

    function getSavedSize() {
      try {
        const raw = GM_getValue("holenModalSize", "");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.w >= 400 && parsed.h >= 420) return parsed;
        }
      } catch {}
      return { w: 600, h: 660 };
    }

    function saveSize(w, h) {
      try {
        GM_setValue("holenModalSize", JSON.stringify({ w: Math.round(w), h: Math.round(h) }));
      } catch {}
    }

    function isYouTubeDark() {
      return document.documentElement.hasAttribute("dark");
    }

    function removeMiniTab() {
      isMinimizedIdle = false;
      document.getElementById(MINI_ID)?.remove();
    }

    function showMiniTab() {
      if (document.getElementById(TOAST_ID)) {
        removeMiniTab();
        return;
      }
      isMinimizedIdle = true;
      if (document.getElementById(MINI_ID)) return;
      const dark = isYouTubeDark();

      const pill = document.createElement("div");
      pill.id = MINI_ID;
      Object.assign(pill.style, {
        position: "fixed",
        right: "20px",
        bottom: "20px",
        zIndex: "2147483646",
        display: "inline-flex",
        alignItems: "center",
        gap: "10px",
        padding: "10px 14px",
        background: dark ? "#1b1a20" : "#fffbf0",
        color: dark ? "#f5efe0" : "#1a1714",
        border: `3px solid ${dark ? "#f5efe0" : "#1a1714"}`,
        boxShadow: dark ? "5px 5px 0 #000000" : "5px 5px 0 #1a1714",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "13px",
        fontWeight: "900",
        letterSpacing: "0.05em",
        cursor: "pointer",
        userSelect: "none",
      });

      const label = document.createElement("span");
      label.textContent = "▼ HOLEN · Restore ↗";

      const closeMini = document.createElement("button");
      closeMini.type = "button";
      closeMini.textContent = "✕";
      closeMini.title = "Close HOLEN";
      Object.assign(closeMini.style, {
        background: "#d42b20",
        color: "#fffbf0",
        border: "1.5px solid #1a1714",
        width: "22px",
        height: "22px",
        fontSize: "12px",
        fontWeight: "900",
        cursor: "pointer",
        lineHeight: "1",
      });
      closeMini.addEventListener("click", (e) => {
        e.stopPropagation();
        destroyModal();
      });

      pill.appendChild(label);
      pill.appendChild(closeMini);
      pill.addEventListener("click", () => showModal());
      document.body.appendChild(pill);
    }

    function destroyModal() {
      isModalVisible = false;
      isDownloadActive = false;
      removeMiniTab();
      document.getElementById(POPUP_ID)?.remove();
      document.getElementById(BACKDROP_ID)?.remove();
    }

    function minimizeModal(showIdleTab) {
      const panel = document.getElementById(POPUP_ID);
      const backdrop = document.getElementById(BACKDROP_ID);
      if (!panel) return;
      isModalVisible = false;
      if (backdrop) backdrop.style.display = "none";
      panel.style.display = "none";
      if (showIdleTab && !isDownloadActive) {
        showMiniTab();
      } else {
        removeMiniTab();
      }
    }

    function hideModal() {
      if (!isDownloadActive) {
        destroyModal();
        return;
      }
      minimizeModal(false);
    }

    function cancelActiveJob() {
      const frame = document.querySelector(`#${POPUP_ID} iframe`);
      try {
        frame?.contentWindow?.postMessage(
          { source: "holen-host", type: "CANCEL_JOB", id: activeJobId },
          "*"
        );
      } catch {}
    }

    function showUpdatePopup(info) {
      if (!info || !info.version || document.getElementById(UPDATE_ID)) return;
      const dark = isYouTubeDark();
      const box = document.createElement("div");
      box.id = UPDATE_ID;
      Object.assign(box.style, {
        position: "fixed",
        right: "20px",
        bottom: document.getElementById(TOAST_ID) || document.getElementById(MINI_ID) ? "118px" : "20px",
        width: "340px",
        maxWidth: "calc(100vw - 32px)",
        zIndex: "2147483647",
        background: dark ? "#1b1a20" : "#fffbf0",
        color: dark ? "#f5efe0" : "#1a1714",
        border: `3px solid ${dark ? "#f5efe0" : "#1a1714"}`,
        boxShadow: dark ? "6px 6px 0 #000000" : "6px 6px 0 #1a1714",
        padding: "14px 16px",
        fontFamily: "system-ui, -apple-system, sans-serif",
      });

      const head = document.createElement("div");
      Object.assign(head.style, {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        marginBottom: "6px",
      });

      const title = document.createElement("div");
      title.textContent = `▼ HOLEN v${info.version} available`;
      Object.assign(title.style, { fontSize: "14px", fontWeight: "900", letterSpacing: "0.02em" });

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.textContent = "✕";
      closeBtn.title = "Dismiss";
      Object.assign(closeBtn.style, {
        background: "transparent",
        color: dark ? "#f5efe0" : "#1a1714",
        border: "none",
        fontSize: "14px",
        fontWeight: "900",
        cursor: "pointer",
      });
      const dismiss = () => {
        try { GM_setValue("holenDismissedVersion", info.version); } catch {}
        box.remove();
      };
      closeBtn.addEventListener("click", dismiss);

      head.appendChild(title);
      head.appendChild(closeBtn);

      const desc = document.createElement("div");
      desc.textContent = info.notes || "A newer version of HOLEN is ready (1-click update).";
      Object.assign(desc.style, {
        fontSize: "12.5px",
        lineHeight: "1.4",
        color: dark ? "#b9b1a0" : "#524c40",
        marginBottom: "11px",
      });

      const actions = document.createElement("div");
      Object.assign(actions.style, { display: "flex", gap: "8px", alignItems: "center" });

      const updateLink = document.createElement("a");
      updateLink.href = info.downloadUrl || `${getHolenOrigin()}/holen-bridge.user.js`;
      updateLink.target = "_blank";
      updateLink.rel = "noreferrer";
      updateLink.textContent = "Update Now";
      Object.assign(updateLink.style, {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "7px 13px",
        background: "#d42b20",
        color: "#fffbf0",
        border: `2px solid ${dark ? "#f5efe0" : "#1a1714"}`,
        boxShadow: "2px 2px 0 #1a1714",
        fontSize: "12.5px",
        fontWeight: "900",
        textDecoration: "none",
        cursor: "pointer",
      });
      updateLink.addEventListener("click", () => {
        try { GM_setValue("holenDismissedVersion", info.version); } catch {}
        setTimeout(() => box.remove(), 300);
      });

      const laterBtn = document.createElement("button");
      laterBtn.type = "button";
      laterBtn.textContent = "Later";
      Object.assign(laterBtn.style, {
        padding: "7px 11px",
        background: "transparent",
        color: dark ? "#f5efe0" : "#1a1714",
        border: `2px solid ${dark ? "#f5efe0" : "#1a1714"}`,
        fontSize: "12.5px",
        fontWeight: "800",
        cursor: "pointer",
      });
      laterBtn.addEventListener("click", dismiss);

      actions.appendChild(updateLink);
      actions.appendChild(laterBtn);
      box.appendChild(head);
      box.appendChild(desc);
      box.appendChild(actions);
      document.body.appendChild(box);
    }

    async function checkForUpdateOnYouTube() {
      try {
        const lastCheck = Number(GM_getValue("holenLastUpdateCheck", 0) || 0);
        const now = Date.now();
        if (lastCheck && now - lastCheck < UPDATE_CHECK_INTERVAL_MS) {
          const cachedRaw = GM_getValue("holenCachedVersionInfo", "");
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw);
            const dismissed = GM_getValue("holenDismissedVersion", "");
            if (cached?.version && compareVersions(cached.version, VERSION) > 0 && dismissed !== cached.version) {
              showUpdatePopup(cached);
            }
          }
          return;
        }
        GM_setValue("holenLastUpdateCheck", now);
        const res = await gmRequest({
          method: "GET",
          url: `${getHolenOrigin()}/version.json?t=${now}`,
          responseType: "text",
          timeout: 10000,
        });
        if (!res || res.status < 200 || res.status >= 300) return;
        const info = JSON.parse(res.responseText);
        if (!info || !info.version) return;
        GM_setValue("holenCachedVersionInfo", JSON.stringify(info));
        const dismissed = GM_getValue("holenDismissedVersion", "");
        if (compareVersions(info.version, VERSION) > 0 && dismissed !== info.version) {
          showUpdatePopup(info);
        }
      } catch {}
    }

    function showModal() {
      removeMiniTab();
      const existing = document.getElementById(POPUP_ID);
      const backdrop = document.getElementById(BACKDROP_ID);
      if (existing && backdrop && currentVideoUrl === window.location.href) {
        isModalVisible = true;
        backdrop.style.display = "block";
        existing.style.display = "flex";
        return;
      }

      destroyModal();
      currentVideoUrl = window.location.href;
      isModalVisible = true;

      const dark = isYouTubeDark();
      const origin = getHolenOrigin();
      const target = new URL(origin);
      target.searchParams.set("embed", "1");
      target.searchParams.set("url", currentVideoUrl);
      target.searchParams.set("theme", dark ? "dark" : "light");

      const saved = getSavedSize();
      const initW = Math.min(saved.w, window.innerWidth - 32);
      const initH = Math.min(saved.h, window.innerHeight - 48);
      const initLeft = Math.max(16, Math.round((window.innerWidth - initW) / 2));
      const initTop = Math.max(20, Math.round((window.innerHeight - initH) / 2));

      const backdropEl = document.createElement("div");
      backdropEl.id = BACKDROP_ID;
      Object.assign(backdropEl.style, {
        position: "fixed",
        inset: "0",
        background: "rgba(10, 9, 12, 0.62)",
        zIndex: "2147483644",
      });
      backdropEl.addEventListener("click", hideModal);

      const panel = document.createElement("div");
      panel.id = POPUP_ID;
      Object.assign(panel.style, {
        position: "fixed",
        left: `${initLeft}px`,
        top: `${initTop}px`,
        width: `${initW}px`,
        height: `${initH}px`,
        minWidth: "400px",
        minHeight: "420px",
        maxWidth: "calc(100vw - 24px)",
        maxHeight: "calc(100vh - 24px)",
        zIndex: "2147483645",
        background: dark ? "#111014" : "#f5efe0",
        border: `3px solid ${dark ? "#f5efe0" : "#1a1714"}`,
        boxShadow: dark ? "8px 8px 0 #000000" : "8px 8px 0 #1a1714",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      });

      const bar = document.createElement("div");
      Object.assign(bar.style, {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "11px 16px",
        background: "#1a1714",
        color: "#fffbf0",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "15px",
        fontWeight: "900",
        letterSpacing: "0.06em",
        flexShrink: "0",
        userSelect: "none",
        cursor: "grab",
        borderBottom: dark ? "2px solid #f5efe0" : "none",
      });

      const titleEl = document.createElement("span");
      titleEl.textContent = "▼ HOLEN · PICK QUALITY";

      const btnGroup = document.createElement("div");
      Object.assign(btnGroup.style, { display: "flex", alignItems: "center", gap: "7px" });

      const minBtn = document.createElement("button");
      minBtn.type = "button";
      minBtn.setAttribute("data-modal-minimize", "1");
      minBtn.textContent = "—";
      minBtn.title = "Minimize";
      Object.assign(minBtn.style, {
        background: "#332e2a",
        color: "#fffbf0",
        border: "2px solid #fffbf0",
        width: "28px",
        height: "28px",
        fontSize: "14px",
        fontWeight: "900",
        cursor: "pointer",
        lineHeight: "1",
      });
      minBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        minimizeModal(true);
      });

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.textContent = "✕";
      closeBtn.title = "Close (Esc)";
      Object.assign(closeBtn.style, {
        background: "#d42b20",
        color: "#fffbf0",
        border: "2px solid #fffbf0",
        width: "28px",
        height: "28px",
        fontSize: "14px",
        fontWeight: "900",
        cursor: "pointer",
        lineHeight: "1",
      });
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        hideModal();
      });

      btnGroup.appendChild(minBtn);
      btnGroup.appendChild(closeBtn);
      bar.appendChild(titleEl);
      bar.appendChild(btnGroup);

      const frame = document.createElement("iframe");
      frame.src = target.toString();
      frame.title = "HOLEN Downloader";
      Object.assign(frame.style, {
        width: "100%",
        flex: "1",
        border: "none",
        background: dark ? "#111014" : "#f5efe0",
      });

      const gripColor = dark ? "#f5efe0" : "#1a1714";
      const grip = document.createElement("div");
      grip.title = "Drag to resize";
      Object.assign(grip.style, {
        position: "absolute",
        right: "0",
        bottom: "0",
        width: "22px",
        height: "22px",
        cursor: "nwse-resize",
        background: `linear-gradient(135deg, transparent 48%, ${gripColor} 48%, ${gripColor} 60%, transparent 60%, transparent 74%, ${gripColor} 74%, ${gripColor} 86%, transparent 86%)`,
        zIndex: "5",
      });

      bar.addEventListener("pointerdown", (e) => {
        if (e.target === closeBtn || e.target === minBtn) return;
        e.preventDefault();
        bar.style.cursor = "grabbing";
        frame.style.pointerEvents = "none";
        const startX = e.clientX;
        const startY = e.clientY;
        const rect = panel.getBoundingClientRect();
        const onMove = (ev) => {
          panel.style.left = `${Math.max(8, Math.min(window.innerWidth - 100, rect.left + (ev.clientX - startX)))}px`;
          panel.style.top = `${Math.max(8, Math.min(window.innerHeight - 60, rect.top + (ev.clientY - startY)))}px`;
        };
        const onUp = () => {
          bar.style.cursor = "grab";
          frame.style.pointerEvents = "auto";
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });

      grip.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        frame.style.pointerEvents = "none";
        const startX = e.clientX;
        const startY = e.clientY;
        const rect = panel.getBoundingClientRect();
        let lastW = rect.width;
        let lastH = rect.height;
        const onMove = (ev) => {
          lastW = Math.max(400, Math.min(window.innerWidth - rect.left - 12, rect.width + (ev.clientX - startX)));
          lastH = Math.max(420, Math.min(window.innerHeight - rect.top - 12, rect.height + (ev.clientY - startY)));
          panel.style.width = `${lastW}px`;
          panel.style.height = `${lastH}px`;
        };
        const onUp = () => {
          frame.style.pointerEvents = "auto";
          saveSize(lastW, lastH);
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });

      panel.appendChild(bar);
      panel.appendChild(frame);
      panel.appendChild(grip);
      document.body.appendChild(backdropEl);
      document.body.appendChild(panel);
    }

    function clearToastTimers() {
      if (toastHideTimer) { clearTimeout(toastHideTimer); toastHideTimer = null; }
      if (toastRemoveTimer) { clearTimeout(toastRemoveTimer); toastRemoveTimer = null; }
    }

    function scheduleToastAutoHide(delayMs) {
      clearToastTimers();
      toastHideTimer = setTimeout(() => {
        if (isDownloadActive) return;
        const t = document.getElementById(TOAST_ID);
        if (t) {
          t.style.opacity = "0";
          t.style.transform = "translateY(12px)";
          toastRemoveTimer = setTimeout(() => {
            if (!isDownloadActive) {
              t.remove();
              if (!isModalVisible && !isMinimizedIdle) destroyModal();
            }
          }, 360);
        } else if (!isModalVisible && !isMinimizedIdle) {
          destroyModal();
        }
      }, delayMs);
    }

    function updateProgressToast(job) {
      if (!job) return;
      activeJobId = job.id || "";
      isDownloadActive = job.status === "downloading" || job.status === "muxing";
      const dark = isYouTubeDark();

      // Belt-and-suspenders auto-hide: ensure modal closes once per new download job
      if (isDownloadActive && isModalVisible && job.id && !autoClosedJobIds.has(job.id)) {
        autoClosedJobIds.add(job.id);
        minimizeModal(false);
      }

      // Remove idle mini tab while progress toast is shown
      removeMiniTab();

      let toast = document.getElementById(TOAST_ID);
      if (!toast) {
        toast = document.createElement("div");
        toast.id = TOAST_ID;
        Object.assign(toast.style, {
          position: "fixed",
          right: "20px",
          bottom: "20px",
          width: "360px",
          maxWidth: "calc(100vw - 32px)",
          zIndex: "2147483647",
          background: dark ? "#1b1a20" : "#fffbf0",
          color: dark ? "#f5efe0" : "#1a1714",
          border: `3px solid ${dark ? "#f5efe0" : "#1a1714"}`,
          boxShadow: dark ? "5px 5px 0 #000000" : "5px 5px 0 #1a1714",
          padding: "13px 15px",
          fontFamily: "system-ui, -apple-system, sans-serif",
          cursor: "pointer",
          opacity: "1",
          transform: "translateY(0)",
          transition: "opacity 0.35s ease, transform 0.35s ease",
        });

        const topRow = document.createElement("div");
        Object.assign(topRow.style, {
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          marginBottom: "5px",
        });

        const heading = document.createElement("div");
        heading.setAttribute("data-toast-title", "1");
        Object.assign(heading.style, {
          fontSize: "14px",
          fontWeight: "900",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          flex: "1",
        });

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.setAttribute("data-toast-cancel", "1");
        cancelBtn.textContent = "Cancel";
        Object.assign(cancelBtn.style, {
          background: "#d42b20",
          color: "#fffbf0",
          border: "1.5px solid #1a1714",
          padding: "2px 8px",
          fontSize: "11px",
          fontWeight: "900",
          cursor: "pointer",
          flexShrink: "0",
        });
        cancelBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          cancelActiveJob();
        });

        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.textContent = "✕";
        dismiss.title = "Dismiss";
        Object.assign(dismiss.style, {
          background: dark ? "#f5efe0" : "#1a1714",
          color: dark ? "#1a1714" : "#fffbf0",
          border: "none",
          width: "22px",
          height: "22px",
          fontSize: "12px",
          fontWeight: "900",
          cursor: "pointer",
          flexShrink: "0",
        });
        dismiss.addEventListener("click", (e) => {
          e.stopPropagation();
          clearToastTimers();
          toast.remove();
          if (!isDownloadActive && !isModalVisible) destroyModal();
        });

        topRow.appendChild(heading);
        topRow.appendChild(cancelBtn);
        topRow.appendChild(dismiss);

        const meta = document.createElement("div");
        meta.setAttribute("data-toast-meta", "1");
        Object.assign(meta.style, {
          fontSize: "13px",
          fontWeight: "800",
          color: dark ? "#b9b1a0" : "#524c40",
          marginBottom: "8px",
        });

        const track = document.createElement("div");
        Object.assign(track.style, {
          height: "10px",
          border: `2px solid ${dark ? "#f5efe0" : "#1a1714"}`,
          background: dark ? "#111014" : "#f5efe0",
          overflow: "hidden",
        });

        const fill = document.createElement("div");
        fill.setAttribute("data-toast-fill", "1");
        Object.assign(fill.style, {
          height: "100%",
          width: "0%",
          background: "#1a56a0",
          transition: "width 0.15s ease",
        });

        track.appendChild(fill);
        toast.appendChild(topRow);
        toast.appendChild(meta);
        toast.appendChild(track);
        toast.addEventListener("click", () => showModal());
        document.body.appendChild(toast);
      }

      if (isDownloadActive) {
        clearToastTimers();
        toast.style.opacity = "1";
        toast.style.transform = "translateY(0)";
      }

      const titleNode = toast.querySelector("[data-toast-title]");
      const metaNode = toast.querySelector("[data-toast-meta]");
      const fillNode = toast.querySelector("[data-toast-fill]");
      const cancelNode = toast.querySelector("[data-toast-cancel]");

      if (titleNode) titleNode.textContent = `▼ HOLEN · ${job.title || "Download"}`;
      if (metaNode) metaNode.textContent = `${job.formatLabel} · ${job.detail}`;
      if (cancelNode) cancelNode.style.display = isDownloadActive ? "inline-block" : "none";
      if (fillNode) {
        fillNode.style.width = `${Math.max(0, Math.min(100, Number(job.progress || 0)))}%`;
        fillNode.style.background =
          job.status === "done" ? "#268a5b" : job.status === "error" || job.status === "canceled" ? "#d42b20" : "#1a56a0";
      }

      // Automatically hide the bottom-right progress toast after finishing
      if (job.status === "done") {
        scheduleToastAutoHide(3500);
      } else if (job.status === "canceled") {
        scheduleToastAutoHide(2000);
      } else if (job.status === "error") {
        scheduleToastAutoHide(8000);
      }
    }

    pageWin.addEventListener("message", (event) => {
      const msg = event.data;
      if (!msg || msg.source !== "holen-embed") return;
      if (msg.type === "CLOSE") {
        hideModal();
      } else if (msg.type === "STARTED") {
        isDownloadActive = true;
        if (msg.id) autoClosedJobIds.add(msg.id);
        minimizeModal(false);
      } else if (msg.type === "JOB_PROGRESS" && msg.job) {
        updateProgressToast(msg.job);
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isModalVisible) hideModal();
    });

    function buildButton(isShort) {
      const btn = document.createElement("button");
      btn.id = BTN_ID;
      btn.type = "button";
      btn.title = "Download right here with HOLEN";
      btn.textContent = isShort ? "▼" : "▼ HOLEN";
      Object.assign(btn.style, isShort
        ? {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "48px",
            height: "48px",
            marginTop: "10px",
            background: "#d42b20",
            color: "#fffbf0",
            border: "2.5px solid #1a1714",
            boxShadow: "3px 3px 0 #1a1714",
            fontFamily: "system-ui, -apple-system, sans-serif",
            fontSize: "18px",
            fontWeight: "900",
            cursor: "pointer",
            flexShrink: "0",
          }
        : {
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
          }
      );

      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isModalVisible) hideModal();
        else showModal();
      });
      return btn;
    }

    function inject() {
      const isShort = window.location.pathname.startsWith("/shorts");
      const isWatch = window.location.pathname.startsWith("/watch");
      if (!isWatch && !isShort) return;
      if (document.getElementById(BTN_ID)) return;
      const target = isShort
        ? document.querySelector("ytd-reel-video-renderer[is-active] #actions")
        : document.querySelector("ytd-watch-metadata #actions #top-level-buttons-computed") ||
          document.querySelector("#actions-inner #top-level-buttons-computed");
      if (target) target.appendChild(buildButton(isShort));
    }

    const observer = new MutationObserver(() => inject());
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("yt-navigate-finish", () => {
      document.getElementById(BTN_ID)?.remove();
      if (!isDownloadActive) destroyModal();
      setTimeout(inject, 300);
    });
    setTimeout(inject, 800);
    setTimeout(() => void checkForUpdateOnYouTube(), 2500);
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
