/* HOLEN YouTube Button — Centered resizable modal + bottom-right live progress bar on YouTube. */
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const BTN_ID = "holen-yt-download-btn";
  const POPUP_ID = "holen-yt-inline-popup";
  const BACKDROP_ID = "holen-yt-backdrop";
  const TOAST_ID = "holen-yt-progress-toast";
  const DEFAULT_ORIGIN = "https://holen.yash0.in";

  let isDownloadActive = false;
  let isModalVisible = false;
  let currentVideoUrl = "";

  function destroyModal() {
    isModalVisible = false;
    isDownloadActive = false;
    document.getElementById(POPUP_ID)?.remove();
    document.getElementById(BACKDROP_ID)?.remove();
  }

  function hideModal() {
    const panel = document.getElementById(POPUP_ID);
    const backdrop = document.getElementById(BACKDROP_ID);
    if (!isDownloadActive) {
      destroyModal();
      return;
    }
    isModalVisible = false;
    if (backdrop) backdrop.style.display = "none";
    if (panel) panel.style.display = "none";
  }

  async function showModal() {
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

    let origin = DEFAULT_ORIGIN;
    try {
      const res = await api.runtime.sendMessage({ ns: "holen", type: "GET_APP_ORIGIN" });
      if (res?.ok && res.origin) origin = res.origin;
    } catch {}

    const target = new URL(origin);
    target.searchParams.set("embed", "1");
    target.searchParams.set("url", currentVideoUrl);

    const initW = Math.min(600, window.innerWidth - 32);
    const initH = Math.min(660, window.innerHeight - 48);
    const initLeft = Math.max(16, Math.round((window.innerWidth - initW) / 2));
    const initTop = Math.max(20, Math.round((window.innerHeight - initH) / 2));

    const backdropEl = document.createElement("div");
    backdropEl.id = BACKDROP_ID;
    Object.assign(backdropEl.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(15, 13, 11, 0.58)",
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
      background: "#f5efe0",
      border: "3px solid #1a1714",
      boxShadow: "8px 8px 0 #1a1714",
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
    });

    const titleEl = document.createElement("span");
    titleEl.textContent = "▼ HOLEN · PICK QUALITY";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "✕";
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

    bar.appendChild(titleEl);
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

    const grip = document.createElement("div");
    grip.title = "Drag to resize";
    Object.assign(grip.style, {
      position: "absolute",
      right: "0",
      bottom: "0",
      width: "22px",
      height: "22px",
      cursor: "nwse-resize",
      background: "linear-gradient(135deg, transparent 48%, #1a1714 48%, #1a1714 60%, transparent 60%, transparent 74%, #1a1714 74%, #1a1714 86%, transparent 86%)",
      zIndex: "5",
    });

    bar.addEventListener("pointerdown", (e) => {
      if (e.target === closeBtn) return;
      e.preventDefault();
      bar.style.cursor = "grabbing";
      frame.style.pointerEvents = "none";
      const startX = e.clientX, startY = e.clientY;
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
      const startX = e.clientX, startY = e.clientY;
      const rect = panel.getBoundingClientRect();
      const onMove = (ev) => {
        panel.style.width = `${Math.max(400, Math.min(window.innerWidth - rect.left - 12, rect.width + (ev.clientX - startX)))}px`;
        panel.style.height = `${Math.max(420, Math.min(window.innerHeight - rect.top - 12, rect.height + (ev.clientY - startY)))}px`;
      };
      const onUp = () => {
        frame.style.pointerEvents = "auto";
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

  function updateProgressToast(job) {
    if (!job) return;
    isDownloadActive = job.status === "downloading" || job.status === "muxing";

    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement("div");
      toast.id = TOAST_ID;
      Object.assign(toast.style, {
        position: "fixed",
        right: "20px",
        bottom: "20px",
        width: "340px",
        maxWidth: "calc(100vw - 32px)",
        zIndex: "2147483647",
        background: "#fffbf0",
        color: "#1a1714",
        border: "3px solid #1a1714",
        boxShadow: "5px 5px 0 #1a1714",
        padding: "12px 14px",
        fontFamily: "system-ui, -apple-system, sans-serif",
        cursor: "pointer",
      });

      const topRow = document.createElement("div");
      Object.assign(topRow.style, { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginBottom: "4px" });

      const heading = document.createElement("div");
      heading.setAttribute("data-toast-title", "1");
      Object.assign(heading.style, { fontSize: "14px", fontWeight: "900", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "1" });

      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.textContent = "✕";
      Object.assign(dismiss.style, { background: "#1a1714", color: "#fffbf0", border: "none", width: "22px", height: "22px", fontSize: "12px", fontWeight: "900", cursor: "pointer", flexShrink: "0" });
      dismiss.addEventListener("click", (e) => { e.stopPropagation(); toast.remove(); });

      topRow.appendChild(heading);
      topRow.appendChild(dismiss);

      const meta = document.createElement("div");
      meta.setAttribute("data-toast-meta", "1");
      Object.assign(meta.style, { fontSize: "13px", fontWeight: "800", color: "#524c40", marginBottom: "8px" });

      const track = document.createElement("div");
      Object.assign(track.style, { height: "10px", border: "2px solid #1a1714", background: "#f5efe0", overflow: "hidden" });

      const fill = document.createElement("div");
      fill.setAttribute("data-toast-fill", "1");
      Object.assign(fill.style, { height: "100%", width: "0%", background: "#1a56a0", transition: "width 0.15s ease" });

      track.appendChild(fill);
      toast.appendChild(topRow);
      toast.appendChild(meta);
      toast.appendChild(track);
      toast.addEventListener("click", () => void showModal());
      document.body.appendChild(toast);
    }

    const titleNode = toast.querySelector("[data-toast-title]");
    const metaNode = toast.querySelector("[data-toast-meta]");
    const fillNode = toast.querySelector("[data-toast-fill]");
    if (titleNode) titleNode.textContent = `▼ HOLEN · ${job.title || "Download"}`;
    if (metaNode) metaNode.textContent = `${job.formatLabel} · ${job.detail}`;
    if (fillNode) {
      fillNode.style.width = `${Math.max(0, Math.min(100, Number(job.progress || 0)))}%`;
      fillNode.style.background = job.status === "done" ? "#268a5b" : job.status === "error" ? "#d42b20" : "#1a56a0";
    }
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || msg.source !== "holen-embed") return;
    if (msg.type === "CLOSE") hideModal();
    else if (msg.type === "JOB_PROGRESS" && msg.job) updateProgressToast(msg.job);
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
      if (isModalVisible) hideModal();
      else void showModal();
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
    if (!isDownloadActive) destroyModal();
    setTimeout(injectButton, 300);
  });
  setTimeout(injectButton, 800);
})();
