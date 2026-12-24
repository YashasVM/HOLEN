/* HOLEN YouTube Button — Injects "▼ HOLEN" + inline floating popup right on YouTube (zero redirect!). */
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const BTN_ID = "holen-yt-download-btn";
  const POPUP_ID = "holen-yt-inline-popup";
  const DEFAULT_ORIGIN = "https://holen.yash0.in";

  function closePopup() {
    const existing = document.getElementById(POPUP_ID);
    if (existing) existing.remove();
  }

  async function togglePopup() {
    const existing = document.getElementById(POPUP_ID);
    if (existing) {
      existing.remove();
      return;
    }

    let origin = DEFAULT_ORIGIN;
    try {
      const res = await api.runtime.sendMessage({ ns: "holen", type: "GET_APP_ORIGIN" });
      if (res?.ok && res.origin) origin = res.origin;
    } catch {}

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
      void togglePopup();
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
