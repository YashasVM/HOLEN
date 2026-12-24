/* HOLEN YouTube Button — Centered modal + minimize-to-pill right on YouTube (keeps downloads alive!). */
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const BTN_ID = "holen-yt-download-btn";
  const POPUP_ID = "holen-yt-inline-popup";
  const BACKDROP_ID = "holen-yt-backdrop";
  const DEFAULT_ORIGIN = "https://holen.yash0.in";

  let isMinimized = false;

  function closePopup() {
    isMinimized = false;
    document.getElementById(POPUP_ID)?.remove();
    document.getElementById(BACKDROP_ID)?.remove();
  }

  function applyLayout(panel, backdrop, frame, minBtn, titleEl) {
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

  async function openOrRestorePopup() {
    const existing = document.getElementById(POPUP_ID);
    if (existing) {
      if (isMinimized) {
        isMinimized = false;
        const backdrop = document.getElementById(BACKDROP_ID);
        const frame = existing.querySelector("iframe");
        const minBtn = existing.querySelector("[data-holen-min]");
        const titleEl = existing.querySelector("[data-holen-title]");
        if (backdrop && frame && minBtn && titleEl) applyLayout(existing, backdrop, frame, minBtn, titleEl);
      } else {
        closePopup();
      }
      return;
    }

    isMinimized = false;
    let origin = DEFAULT_ORIGIN;
    try {
      const res = await api.runtime.sendMessage({ ns: "holen", type: "GET_APP_ORIGIN" });
      if (res?.ok && res.origin) origin = res.origin;
    } catch {}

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
      applyLayout(panel, backdrop, frame, minBtn, titleEl);
    };

    minBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleMinimize();
    });
    titleEl.addEventListener("click", () => {
      if (isMinimized) toggleMinimize();
    });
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

    applyLayout(panel, backdrop, frame, minBtn, titleEl);
    document.body.appendChild(backdrop);
    document.body.appendChild(panel);
  }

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
      void openOrRestorePopup();
    });
    return btn;
  }

  function injectButton() {
    if (!/\/(watch|shorts)/.test(window.location.pathname)) return;
    if (document.getElementById(BTN_ID)) return;
    const target =
      document.querySelector("ytd-watch-metadata #actions #top-level-buttons-computed") ||
      document.querySelector("#actions-inner #top-level-buttons-computed") ||
      document.querySelector("ytd-reel-video-renderer[is-active] #actions");
    if (target) target.appendChild(buildButton());
  }

  const observer = new MutationObserver(() => injectButton());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("yt-navigate-finish", () => {
    closePopup();
    setTimeout(injectButton, 300);
  });
  setTimeout(injectButton, 800);
})();
