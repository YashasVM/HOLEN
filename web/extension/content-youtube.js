/* HOLEN YouTube Button — Centered resizable modal + auto-dark + live bottom-right progress bar. */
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
  let activeJobId = "";

  const isYouTubeDark = () => document.documentElement.hasAttribute("dark");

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

  function cancelActiveJob() {
    const frame = document.querySelector(`#${POPUP_ID} iframe`);
    try {
      frame?.contentWindow?.postMessage({ source: "holen-host", type: "CANCEL_JOB", id: activeJobId }, "*");
    } catch {}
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
    let savedW = 600, savedH = 660;
    try {
      const res = await api.runtime.sendMessage({ ns: "holen", type: "GET_APP_ORIGIN" });
      if (res?.ok && res.origin) origin = res.origin;
      const st = await api.storage.local.get("holenModalSize");
      if (st?.holenModalSize?.w >= 400 && st?.holenModalSize?.h >= 420) {
        savedW = st.holenModalSize.w;
        savedH = st.holenModalSize.h;
      }
    } catch {}

    const dark = isYouTubeDark();
    const target = new URL(origin);
    target.searchParams.set("embed", "1");
    target.searchParams.set("url", currentVideoUrl);
    target.searchParams.set("theme", dark ? "dark" : "light");

    const initW = Math.min(savedW, window.innerWidth - 32);
    const initH = Math.min(savedH, window.innerHeight - 48);
    const initLeft = Math.max(16, Math.round((window.innerWidth - initW) / 2));
    const initTop = Math.max(20, Math.round((window.innerHeight - initH) / 2));

    const backdropEl = document.createElement("div");
    backdropEl.id = BACKDROP_ID;
    Object.assign(backdropEl.style, { position: "fixed", inset: "0", background: "rgba(10, 9, 12, 0.62)", zIndex: "2147483644" });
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
      display: "flex", alignItems: "center", justifyContent: "space-between", padding: "11px 16px",
      background: "#1a1714", color: "#fffbf0", fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "15px", fontWeight: "900", letterSpacing: "0.06em", flexShrink: "0", userSelect: "none", cursor: "grab",
      borderBottom: dark ? "2px solid #f5efe0" : "none",
    });

    const titleEl = document.createElement("span");
    titleEl.textContent = "▼ HOLEN · PICK QUALITY";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "✕";
    Object.assign(closeBtn.style, { background: "#d42b20", color: "#fffbf0", border: "2px solid #fffbf0", width: "28px", height: "28px", fontSize: "14px", fontWeight: "900", cursor: "pointer", lineHeight: "1" });
    closeBtn.addEventListener("click", (e) => { e.stopPropagation(); hideModal(); });

    bar.appendChild(titleEl);
    bar.appendChild(closeBtn);

    const frame = document.createElement("iframe");
    frame.src = target.toString();
    frame.title = "HOLEN Downloader";
    Object.assign(frame.style, { width: "100%", flex: "1", border: "none", background: dark ? "#111014" : "#f5efe0" });

    const gripColor = dark ? "#f5efe0" : "#1a1714";
    const grip = document.createElement("div");
    grip.title = "Drag to resize";
    Object.assign(grip.style, {
      position: "absolute", right: "0", bottom: "0", width: "22px", height: "22px", cursor: "nwse-resize", zIndex: "5",
      background: `linear-gradient(135deg, transparent 48%, ${gripColor} 48%, ${gripColor} 60%, transparent 60%, transparent 74%, ${gripColor} 74%, ${gripColor} 86%, transparent 86%)`,
    });

    bar.addEventListener("pointerdown", (e) => {
      if (e.target === closeBtn) return;
      e.preventDefault();
      bar.style.cursor = "grabbing";
      frame.style.pointerEvents = "none";
      const startX = e.clientX, startY = e.clientY, rect = panel.getBoundingClientRect();
      const onMove = (ev) => {
        panel.style.left = `${Math.max(8, Math.min(window.innerWidth - 100, rect.left + (ev.clientX - startX)))}px`;
        panel.style.top = `${Math.max(8, Math.min(window.innerHeight - 60, rect.top + (ev.clientY - startY)))}px`;
      };
      const onUp = () => { bar.style.cursor = "grab"; frame.style.pointerEvents = "auto"; window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      frame.style.pointerEvents = "none";
      const startX = e.clientX, startY = e.clientY, rect = panel.getBoundingClientRect();
      let lastW = rect.width, lastH = rect.height;
      const onMove = (ev) => {
        lastW = Math.max(400, Math.min(window.innerWidth - rect.left - 12, rect.width + (ev.clientX - startX)));
        lastH = Math.max(420, Math.min(window.innerHeight - rect.top - 12, rect.height + (ev.clientY - startY)));
        panel.style.width = `${lastW}px`;
        panel.style.height = `${lastH}px`;
      };
      const onUp = () => {
        frame.style.pointerEvents = "auto";
        api.storage.local.set({ holenModalSize: { w: Math.round(lastW), h: Math.round(lastH) } }).catch(() => {});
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
    activeJobId = job.id || "";
    isDownloadActive = job.status === "downloading" || job.status === "muxing";
    const dark = isYouTubeDark();

    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement("div");
      toast.id = TOAST_ID;
      Object.assign(toast.style, {
        position: "fixed", right: "20px", bottom: "20px", width: "360px", maxWidth: "calc(100vw - 32px)", zIndex: "2147483647",
        background: dark ? "#1b1a20" : "#fffbf0", color: dark ? "#f5efe0" : "#1a1714",
        border: `3px solid ${dark ? "#f5efe0" : "#1a1714"}`, boxShadow: dark ? "5px 5px 0 #000000" : "5px 5px 0 #1a1714",
        padding: "13px 15px", fontFamily: "system-ui, -apple-system, sans-serif", cursor: "pointer",
      });

      const topRow = document.createElement("div");
      Object.assign(topRow.style, { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginBottom: "5px" });

      const heading = document.createElement("div");
      heading.setAttribute("data-toast-title", "1");
      Object.assign(heading.style, { fontSize: "14px", fontWeight: "900", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "1" });

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.setAttribute("data-toast-cancel", "1");
      cancelBtn.textContent = "Cancel";
      Object.assign(cancelBtn.style, { background: "#d42b20", color: "#fffbf0", border: "1.5px solid #1a1714", padding: "2px 8px", fontSize: "11px", fontWeight: "900", cursor: "pointer", flexShrink: "0" });
      cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); cancelActiveJob(); });

      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.textContent = "✕";
      Object.assign(dismiss.style, { background: dark ? "#f5efe0" : "#1a1714", color: dark ? "#1a1714" : "#fffbf0", border: "none", width: "22px", height: "22px", fontSize: "12px", fontWeight: "900", cursor: "pointer", flexShrink: "0" });
      dismiss.addEventListener("click", (e) => { e.stopPropagation(); toast.remove(); });

      topRow.appendChild(heading);
      topRow.appendChild(cancelBtn);
      topRow.appendChild(dismiss);

      const meta = document.createElement("div");
      meta.setAttribute("data-toast-meta", "1");
      Object.assign(meta.style, { fontSize: "13px", fontWeight: "800", color: dark ? "#b9b1a0" : "#524c40", marginBottom: "8px" });

      const track = document.createElement("div");
      Object.assign(track.style, { height: "10px", border: `2px solid ${dark ? "#f5efe0" : "#1a1714"}`, background: dark ? "#111014" : "#f5efe0", overflow: "hidden" });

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
    const cancelNode = toast.querySelector("[data-toast-cancel]");
    if (titleNode) titleNode.textContent = `▼ HOLEN · ${job.title || "Download"}`;
    if (metaNode) metaNode.textContent = `${job.formatLabel} · ${job.detail}`;
    if (cancelNode) cancelNode.style.display = isDownloadActive ? "inline-block" : "none";
    if (fillNode) {
      fillNode.style.width = `${Math.max(0, Math.min(100, Number(job.progress || 0)))}%`;
      fillNode.style.background = job.status === "done" ? "#268a5b" : job.status === "error" || job.status === "canceled" ? "#d42b20" : "#1a56a0";
    }
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || msg.source !== "holen-embed") return;
    if (msg.type === "CLOSE") hideModal();
    else if (msg.type === "STARTED") { isDownloadActive = true; hideModal(); }
    else if (msg.type === "JOB_PROGRESS" && msg.job) updateProgressToast(msg.job);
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
      ? { display: "inline-flex", alignItems: "center", justifyContent: "center", width: "48px", height: "48px", marginTop: "10px", background: "#d42b20", color: "#fffbf0", border: "2.5px solid #1a1714", boxShadow: "3px 3px 0 #1a1714", fontFamily: "system-ui, -apple-system, sans-serif", fontSize: "18px", fontWeight: "900", cursor: "pointer", flexShrink: "0" }
      : { display: "inline-flex", alignItems: "center", gap: "6px", height: "36px", padding: "0 14px", marginLeft: "8px", background: "#d42b20", color: "#fffbf0", border: "2px solid #1a1714", boxShadow: "3px 3px 0 #1a1714", fontFamily: "system-ui, -apple-system, sans-serif", fontSize: "13px", fontWeight: "800", letterSpacing: "0.06em", cursor: "pointer", flexShrink: "0" }
    );
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isModalVisible) hideModal();
      else void showModal();
    });
    return btn;
  }

  function injectButton() {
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

  const observer = new MutationObserver(() => injectButton());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("yt-navigate-finish", () => {
    document.getElementById(BTN_ID)?.remove();
    if (!isDownloadActive) destroyModal();
    setTimeout(injectButton, 300);
  });
  setTimeout(injectButton, 800);
})();
