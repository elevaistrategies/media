// script.js (module)
// All app logic lives here.
// Config constants live ONLY in media.config.js.

import { ACTIVE_GROUP, VIDEO_GROUPS } from "./media.config.js";

const INTRO_KEY = "elevai_media_intro_seen_v1";

// === INTRO TESTING / TIMING CONTROLS ===
// Toggle behavior is also exposed in the UI (“Intro Always”).
// Edit these seconds if you want different timings.
const INTRO_ALWAYS_KEY = "elevai_media_intro_always_v1";
const INTRO_PLANNED_EXIT_SECONDS = 4.6;   // planned exit (seconds)
const INTRO_WATCHDOG_SECONDS = 5.0;        // HARD fail-safe (seconds) MUST be <= 5.0
const INTRO_CUT_MIN_MS = 450;
const INTRO_CUT_MAX_MS = 600;
const INTRO_TILE_DRIFT_MULT = 0.75; // slower drifting film tiles
const INTRO_HIGHLIGHT_DRIFT_MULT = 0.85; // slightly slower highlight roaming

const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const state = {
  activeGroupId: ACTIVE_GROUP,
  query: "",
  compact: false,
  introAlways: false,
  introRunning: false,
  introTiles: [],
  introCutTimer: null,
  introExitTimer: null,
  introWatchdog: null,
  introFallbackMode: false,
  introStartTs: 0,
  lastClickFlash: 0,
  bgClickHueBoostUntil: 0,
  modal: {
    isOpen: false,
    loadTimer: null
  }
};

function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
function rand(a, b) { return a + Math.random() * (b - a); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function escapeHtml(s = "") { return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }

function normalizeGroups() {
  // Ensure VIDEO_GROUPS behaves even if keys are strings.
  const ids = Object.keys(VIDEO_GROUPS).map(k => Number(k)).filter(n => Number.isFinite(n)).sort((a, b) => a - b);
  return ids;
}

function getGroup(id) {
  return VIDEO_GROUPS[id] ?? VIDEO_GROUPS[String(id)];
}

function getAllVideosFlat() {
  const ids = normalizeGroups();
  const out = [];
  for (const gid of ids) {
    const g = getGroup(gid);
    if (!g?.videos?.length) continue;
    for (const v of g.videos) {
      out.push({ ...v, _groupId: gid });
    }
  }
  return out;
}

/* =========================
   URL Parsing + Thumbnails
========================= */

function parseVideoUrl(url) {
  const u = String(url || "").trim();

  // Direct file
  if (/\.(mp4|webm)(\?|#|$)/i.test(u)) {
    return { type: "file", src: u };
  }

  // YouTube (watch)
  // https://www.youtube.com/watch?v=ID
  // youtu.be/ID
  // shorts: https://www.youtube.com/shorts/ID
  const ytMatch =
    u.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{6,})/) ||
    u.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{6,})/);

  if (ytMatch) {
    const id = ytMatch[1];
    // Use youtube-nocookie for slightly less tracking drama
    const embed = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
    const thumb = `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
    return { type: "youtube", id, src: embed, thumb };
  }

  // Vimeo
  const vm = u.match(/vimeo\.com\/(\d{6,})/);
  if (vm) {
    const id = vm[1];
    const embed = `https://player.vimeo.com/video/${id}?autoplay=1&title=0&byline=0&portrait=0`;
    // Vimeo thumbnail requires API; we’ll generate a fallback thumb unless user supplies one.
    return { type: "vimeo", id, src: embed, thumb: null };
  }

  // Unknown -> treat as external iframe attempt
  return { type: "unknown", src: u };
}

function makeFallbackThumbDataUri(title = "Video", tag = "") {
  // Lightweight inline SVG placeholder
  const t = escapeHtml(title).slice(0, 42);
  const g = escapeHtml(tag).slice(0, 18);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720">
  <defs>
    <radialGradient id="a" cx="20%" cy="20%" r="90%">
      <stop offset="0" stop-color="rgba(124,92,255,0.55)"/>
      <stop offset="0.45" stop-color="rgba(0,214,255,0.22)"/>
      <stop offset="1" stop-color="rgba(255,255,255,0.04)"/>
    </radialGradient>
    <linearGradient id="b" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="rgba(0,0,0,0)"/>
      <stop offset="1" stop-color="rgba(0,0,0,0.6)"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#a)"/>
  <rect width="1280" height="720" fill="url(#b)"/>
  <g fill="rgba(233,236,255,0.88)" font-family="system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial" >
    <text x="56" y="560" font-size="64" font-weight="800">${t}</text>
    <text x="56" y="620" font-size="34" font-weight="700" opacity="0.8">${g}</text>
    <text x="56" y="100" font-size="34" font-weight="700" opacity="0.55">ElevAI Media</text>
  </g>
  <g opacity="0.85">
    <circle cx="1080" cy="170" r="120" fill="rgba(255,255,255,0.06)"/>
    <path d="M1040 120v100l110-50z" fill="rgba(233,236,255,0.75)"/>
  </g>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function getVideoThumb(video) {
  if (video.thumbnail) return video.thumbnail;
  const parsed = parseVideoUrl(video.url);
  if (parsed.type === "youtube" && parsed.thumb) return parsed.thumb;
  // Vimeo / file / unknown
  return makeFallbackThumbDataUri(video.title || "Untitled", video.tag || "");
}

/* =========================
   DOM refs
========================= */

const els = {
  groupButtons: $("#groupButtons"),
  compactToggle: $("#compactToggle"),
  searchInput: $("#searchInput"),
  searchMeta: $("#searchMeta"),
  pillActiveGroup: $("#pillActiveGroup"),
  pillVideoCount: $("#pillVideoCount"),
  gridNote: $("#gridNote"),
  videoGrid: $("#videoGrid"),
// Intro
  introOverlay: $("#introOverlay"),
  introStage: $("#introStage"),
  introEnterBtn: $("#introEnterBtn"),
  introHighlightFrame: $("#introHighlightFrame"),
  introHighlightLabel: $("#introHighlightLabel"),
  introStrobe: $("#introStrobe"),
  wandSvg: $("#wandSvg"),
  wandPath: $("#wandPath"),

  // Modal
  modal: $("#modal"),
  modalBackdrop: $("#modalBackdrop"),
  modalPanel: $(".modal__panel"),
  modalCloseBtn: $("#modalCloseBtn"),
  modalCloseBtn2: $("#modalCloseBtn2"),
  modalTitle: $("#modalTitle"),
  modalMeta: $("#modalMeta"),
  modalPlayer: $("#modalPlayer"),
  modalFallback: $("#modalFallback"),
  modalOpenExternal: $("#modalOpenExternal"),

  // Bg
  bgCanvas: $("#bgCanvas"),
  cursorLight: $("#cursorLight"),

  // Intro testing toggle
  introAlwaysToggle: $("#introAlwaysToggle")
};

/* =========================
   Groups + Grid Rendering
========================= */

function setActiveGroup(id) {
  state.activeGroupId = id;
  renderGroups();
  setupSocialDuoStrokes();
  renderGrid();
  updateHeroPills();
}

function renderGroups() {
  const ids = normalizeGroups();
  els.groupButtons.innerHTML = ids.map(gid => {
    const g = getGroup(gid);
    const active = gid === state.activeGroupId ? "is-active" : "";
    const name = escapeHtml(g?.name ?? `Group ${gid}`);
    return `<button class="groupBtn ${active}" type="button" data-gid="${gid}">${name}</button>`;
  }).join("");

  $$(".groupBtn", els.groupButtons).forEach(btn => {
    btn.addEventListener("click", () => {
      const gid = Number(btn.dataset.gid);
      if (!Number.isFinite(gid)) return;
      setActiveGroup(gid);
    });
  });
}

function getActiveVideos() {
  const g = getGroup(state.activeGroupId);
  const vids = Array.isArray(g?.videos) ? g.videos : [];
  return vids.map(v => ({ ...v }));
}

function matchesQuery(video, q) {
  if (!q) return true;
  const hay = [
    video.title, video.tag, video.description, video.url
  ].filter(Boolean).join(" ").toLowerCase();
  return hay.includes(q);
}

function renderGrid() {
  const vids = getActiveVideos();
  const q = state.query.trim().toLowerCase();
  const filtered = vids.filter(v => matchesQuery(v, q));

  const compactClass = state.compact ? "is-compact" : "";
  document.documentElement.style.setProperty("--gridCols", state.compact ? "4" : "3");

  // Responsive overrides still apply; CSS media queries will clamp.
  const g = getGroup(state.activeGroupId);
  const gName = g?.name ?? "—";
  els.gridNote.textContent = `${filtered.length} shown • ${vids.length} total in “${gName}”`;

  els.videoGrid.classList.toggle("grid--compact", !!compactClass);

  if (!filtered.length) {
    els.videoGrid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1; cursor: default;">
        <div class="card__body">
          <div class="card__title">No matches.</div>
          <div class="card__desc">Your search just crossed the multiverse and found… nothing. 🫠</div>
        </div>
      </div>
    `;
    return;
  }

  els.videoGrid.innerHTML = filtered.map((v, idx) => {
    const title = escapeHtml(v.title || "Untitled");
    const tag = v.tag ? `<span class="tag">${escapeHtml(v.tag)}</span>` : "";
    const desc = escapeHtml(v.description || "");
    const url = escapeHtml(v.url || "");
    const thumb = getVideoThumb(v);
    return `
      <article class="card" role="button" tabindex="0" data-idx="${idx}" aria-label="Open video: ${title}">
        <div class="thumb">
          <img src="${thumb}" alt="" loading="lazy" />
        </div>
        <div class="card__body">
          <div class="card__top">
            <div class="card__title">${title}</div>
            ${tag}
          </div>
          <div class="card__desc">${desc}</div>
          <div class="card__url">${url}</div>
        </div>
      </article>
    `;
  }).join("");

  const cards = $$(".card", els.videoGrid);
  cards.forEach(card => {
    const open = () => {
      const idx = Number(card.dataset.idx);
      if (!Number.isFinite(idx)) return;
      const v = filtered[idx];
      if (!v) return;
      openModal(v);
    };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
    });
  });

  els.searchMeta.textContent = q ? `${filtered.length} match${filtered.length === 1 ? "" : "es"} in this group.` : "Ready.";
}

function updateHeroPills() {
  const g = getGroup(state.activeGroupId);
  const gName = g?.name ?? "—";
  const total = (g?.videos?.length ?? 0);
  els.pillActiveGroup.textContent = `Active: ${gName}`;
  els.pillVideoCount.textContent = `Videos: ${total}`;
}

/* =========================
   Modal Player (NEVER STUCK)
========================= */

function clearModalPlayer() {
  // Remove old iframe/video
  const old = $$("iframe,video", els.modalPlayer);
  old.forEach(n => {
    try {
      if (n.tagName === "IFRAME") n.src = "about:blank";
      if (n.tagName === "VIDEO") { n.pause(); n.removeAttribute("src"); n.load(); }
    } catch {}
    n.remove();
  });
  // Keep fallback on until we confirm load
  showModalFallback(true);
  if (state.modal.loadTimer) {
    clearTimeout(state.modal.loadTimer);
    state.modal.loadTimer = null;
  }
}

function showModal(isOpen) {
  state.modal.isOpen = isOpen;
  els.modal.classList.toggle("is-open", isOpen);
  els.modal.setAttribute("aria-hidden", isOpen ? "false" : "true");
  document.body.style.overflow = isOpen ? "hidden" : "";
}

function showModalFallback(show) {
  els.modalFallback.style.display = show ? "flex" : "none";
}

function openModal(video) {
  clearModalPlayer();
  showModal(true);

  const title = video.title || "Video";
  els.modalTitle.textContent = title;
  els.modalMeta.textContent = video.description || video.tag || "";
  els.modalOpenExternal.href = video.url || "#";

  const parsed = parseVideoUrl(video.url);

  // Always set a "too long" failsafe: keep fallback visible with links
  const FAIL_MS = 2600;
  state.modal.loadTimer = setTimeout(() => {
    // If load hasn't succeeded, fallback stays visible (trap avoided)
    showModalFallback(true);
  }, FAIL_MS);

  if (parsed.type === "file") {
    const v = document.createElement("video");
    v.src = parsed.src;
    v.controls = true;
    v.playsInline = true;
    v.preload = "metadata";

    v.addEventListener("loadeddata", () => {
      showModalFallback(false);
      if (state.modal.loadTimer) clearTimeout(state.modal.loadTimer);
    });

    v.addEventListener("error", () => {
      showModalFallback(true);
      if (state.modal.loadTimer) clearTimeout(state.modal.loadTimer);
    });

    els.modalPlayer.appendChild(v);
    // If it loads fast, great. If not, fallback remains.
    return;
  }

  // iframe-based
  const iframe = document.createElement("iframe");
  iframe.allow = "autoplay; fullscreen; picture-in-picture";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.src = parsed.src || video.url || "";
  iframe.loading = "eager";

  // We treat onload as “good enough to hide fallback”.
  iframe.addEventListener("load", () => {
    showModalFallback(false);
    if (state.modal.loadTimer) clearTimeout(state.modal.loadTimer);
  });

  iframe.addEventListener("error", () => {
    showModalFallback(true);
    if (state.modal.loadTimer) clearTimeout(state.modal.loadTimer);
  });

  els.modalPlayer.appendChild(iframe);
}

function closeModal() {
  clearModalPlayer();
  showModal(false);
}

function bindModalEvents() {
  els.modalCloseBtn.addEventListener("click", closeModal);
  els.modalCloseBtn2.addEventListener("click", closeModal);
  els.modalBackdrop.addEventListener("click", closeModal);

  document.addEventListener("keydown", (e) => {
    if (!state.modal.isOpen) return;
    if (e.key === "Escape") closeModal();
  });
}

/* =========================
   Intro Overlay (Cinematic)
========================= */

function setIntroVisible(show) {
  if (!els.introOverlay) return;
  els.introOverlay.classList.toggle("is-hidden", !show);
  els.introOverlay.style.display = show ? "flex" : "none";
}

function shouldRunIntro(){
  if (prefersReducedMotion) return false;
  if (state.introAlways) return true;
  return localStorage.getItem(INTRO_KEY) !== "1";
}

function markIntroSeen() {
  try { localStorage.setItem(INTRO_KEY, "1"); } catch { }
}

function replayIntro() {
  // Force intro, even for returning users.
  try { localStorage.removeItem(INTRO_KEY); } catch { }
  startIntro(true);
}

function introFlashStrobe() {
  if (!els.introStrobe) return;
  els.introStrobe.style.opacity = "1";
  setTimeout(() => { els.introStrobe.style.opacity = "0"; }, 90);
}


const ELEVAI_PATHS = [
  // Deterministic, legible “ElevAI” wand-lettering in a 0..100 viewBox.
  // Keep it playful via gentle group wobble + animated gradient (not by mangling letters).
  `M10 70 L10 35
   M10 35 L22 35
   M10 52 L20 52
   M10 70 L22 70

   M28 35 L28 70

   M34 57
   C34 47, 46 47, 46 57
   C46 68, 34 68, 34 57
   M34 57 L46 57

   M50 35 L55 70 L60 35

   M66 70 L72 35 L78 70
   M69 56 L75 56

   M85 35 L92 35
   M88.5 35 L88.5 70
   M85 70 L92 70`
];

function setWandGradient(){
  // Neon shuffle per cut: rotate hues so the word feels “alive”.
  const svg = els.wandSvg;
  if (!svg) return;
  const stops = Array.from(svg.querySelectorAll("#wandGrad stop"));
  if (!stops.length) return;

  const base = rand(0, 360);
  const hues = [base, base + 80, base + 160, base + 240];
  const alphas = [0.95, 0.95, 0.92, 0.90];

  for (let i = 0; i < stops.length; i++) {
    const h = (hues[i % hues.length]) % 360;
    stops[i].setAttribute("stop-color", `hsla(${h}, 98%, 62%, ${alphas[i % alphas.length]})`);
  }
}


function pulseWand(){
  // Keep the word spelled and visible; just “energize” it on each cut.
  setWandGradient();

  const g = $("#wandGroup");
  if (g) {
    const tx = rand(-0.35, 0.35);
    const ty = rand(-0.35, 0.35);
    const rot = rand(-0.9, 0.9);
    g.setAttribute("transform", `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) rotate(${rot.toFixed(2)} 50 50)`);
  }

  // Quick glow pulse via opacity nudge (no redraw)
  const paths = [$("#wandPath1"), $("#wandPath2"), $("#wandPath3")].filter(Boolean);
  for (const p of paths){
    p.animate([{ opacity: Number(p.style.opacity || 1) }, { opacity: 1 }], { duration: prefersReducedMotion ? 0 : 220, easing: "ease-out" });
  }
}

function setWandWord(){
  const d = pick(ELEVAI_PATHS);
  const p1 = $("#wandPath1");
  const p2 = $("#wandPath2");
  const p3 = $("#wandPath3");
  if (!p1 || !p2 || !p3) return;

  p1.setAttribute("d", d);
  p2.setAttribute("d", d);
  p3.setAttribute("d", d);

  // Playful wobble per cut
  const g = $("#wandGroup");
  if (g) {
    const tx = rand(-0.45, 0.45);
    const ty = rand(-0.45, 0.45);
    const rot = rand(-1.2, 1.2);
    g.setAttribute("transform", `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) rotate(${rot.toFixed(2)} 50 50)`);
  }
}

function animateWandStroke(){
  setWandWord();
  setWandGradient();

  const paths = [$("#wandPath1"), $("#wandPath2"), $("#wandPath3")].filter(Boolean);
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    const len = p.getTotalLength?.() ?? 240;

    p.style.strokeDasharray = String(len);
    p.style.strokeDashoffset = String(len);

    // Force reflow to restart animation
    void p.getBoundingClientRect();

    const duration = prefersReducedMotion ? 0 : 320;
    const delay = prefersReducedMotion ? 0 : i * 36;

    p.animate(
      [{ strokeDashoffset: len, opacity: Number(p.style.opacity || 1) }, { strokeDashoffset: 0, opacity: Number(p.style.opacity || 1) }],
      { duration, delay, easing: "cubic-bezier(.2,.9,.2,1)", fill: "forwards" }
    );
  }
}


function buildIntroTiles(videoList) {
  // Create film tiles that drift around like a screensaver.
  // These are NOT iframes; they’re just thumbnails.
  const stage = els.introStage;
  if (!stage) return;

  // Clear existing tiles
  $$(".introTile", stage).forEach(n => n.remove());

  const count = clamp(Math.floor((window.innerWidth * window.innerHeight) / 120000), 10, 18);
  const picks = [];
  for (let i = 0; i < count; i++) {
    picks.push(pick(videoList));
  }

  const tiles = [];
  const rect = stage.getBoundingClientRect();

  // Responsive tile size (keeps montage clean on mobile)
  const w = clamp(Math.round(rect.width * 0.22), 118, 178);
  const h = Math.round(w * 0.61);

  for (let i = 0; i < count; i++) {
    const v = picks[i];
    const tile = document.createElement("div");
    tile.className = "introTile";
    tile.style.width = `${w}px`;
    tile.style.height = `${h}px`;

    const img = document.createElement("img");
    img.alt = "";
    img.src = getVideoThumb(v);
    img.loading = "eager";
    tile.appendChild(img);

    // Random initial placement
    const x = rand(0, Math.max(0, rect.width - w));
    const y = rand(0, Math.max(0, rect.height - h));
    tile.style.left = `${x}px`;
    tile.style.top = `${y}px`;

    // Drift vectors
    const vx = rand(-18, 18) * (prefersReducedMotion ? 0.25 : 1) * INTRO_TILE_DRIFT_MULT;
    const vy = rand(-14, 14) * (prefersReducedMotion ? 0.25 : 1) * INTRO_TILE_DRIFT_MULT;
    const rot = rand(-4, 4);

    stage.appendChild(tile);
    tiles.push({ el: tile, x, y, vx, vy, rot, w, h });
  }

  state.introTiles = tiles;
}


function stopIntroHighlight() {
  const frame = els.introHighlightFrame;
  if (!frame) return;
  const iframe = $("iframe", frame);
  if (iframe) {
    try { iframe.src = "about:blank"; } catch {}
    iframe.remove();
  }
  // Reset any fallback styling
  frame.style.background = "";
  frame.style.borderColor = "";
  if (els.introHighlightLabel) els.introHighlightLabel.textContent = "Loading…";
}

function ensureIntroHighlightIframe() {
  // IMPORTANT: single iframe, created once.
  const frame = els.introHighlightFrame;
  if (!frame) return null;

  let iframe = $("iframe", frame);
  if (!iframe) {
    iframe = document.createElement("iframe");
    iframe.allow = "autoplay; fullscreen; picture-in-picture";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.loading = "eager";
    iframe.title = "Intro highlight";
    frame.insertBefore(iframe, frame.firstChild);
  }
  return iframe;
}

function moveIntroHighlight() {
  const stage = els.introStage;
  const frame = els.introHighlightFrame;
  if (!stage || !frame) return;

  const rect = stage.getBoundingClientRect();
  const fw = frame.getBoundingClientRect().width;
  const fh = frame.getBoundingClientRect().height;

  const x = rand(10, Math.max(10, rect.width - fw - 10));
  const y = rand(10, Math.max(10, rect.height - fh - 10));

  frame.style.left = `${x}px`;
  frame.style.top = `${y}px`;

  const tilt = rand(-2.2, 2.2);
  frame.style.transform = `rotate(${tilt}deg)`;
}

function introFallbackMontage() {
  // If embeds are blocked, we keep the same visual vibe:
  // highlight frame becomes an animated gradient tile (no iframe dependency).
  const frame = els.introHighlightFrame;
  if (!frame) return;

  const iframe = $("iframe", frame);
  if (iframe) iframe.style.display = "none";

  frame.style.background =
    "radial-gradient(140% 140% at 20% 20%, rgba(124,92,255,0.28), rgba(0,214,255,0.12), rgba(0,0,0,0.25))";
  frame.style.borderColor = "rgba(255,255,255,0.20)";
  els.introHighlightLabel.textContent = "Montage (fallback)";
}

function setIntroHighlightSrc(video) {
  const iframe = ensureIntroHighlightIframe();
  if (!iframe) return;

  const parsed = parseVideoUrl(video.url);

  // Use embeds when possible; for direct file we still do fallback visuals (intro requires SINGLE iframe).
  if (parsed.type === "file") {
    state.introFallbackMode = true;
    introFallbackMontage();
    return;
  }

  iframe.style.display = "";
  iframe.src = parsed.src || video.url || "";
  els.introHighlightLabel.textContent = video.title || video.tag || "Highlight";

  // Detect blocked embeds: if onload never fires quickly, flip to fallback montage
  let loaded = false;
  const onload = () => {
    loaded = true;
    state.introFallbackMode = false;
    iframe.removeEventListener("load", onload);
  };
  iframe.addEventListener("load", onload);

  setTimeout(() => {
    if (!loaded) {
      state.introFallbackMode = true;
      introFallbackMontage();
    }
  }, 1200);
}

function tickIntroTiles() {
  if (!state.introRunning) return;
  const stage = els.introStage;
  if (!stage) return;

  const rect = stage.getBoundingClientRect();

  for (const t of state.introTiles) {
    t.x += t.vx * (prefersReducedMotion ? 0.35 : 1);
    t.y += t.vy * (prefersReducedMotion ? 0.35 : 1);

    if (t.x < -30 || t.x > rect.width - t.w + 30) t.vx *= -1;
    if (t.y < -30 || t.y > rect.height - t.h + 30) t.vy *= -1;

    t.el.style.left = `${t.x}px`;
    t.el.style.top = `${t.y}px`;
    t.el.style.transform = `rotate(${t.rot}deg)`;
  }

  requestAnimationFrame(tickIntroTiles);
}

function startIntro(force = false) {
  // Reduced motion: skip completely.
  if (prefersReducedMotion) {
    setIntroVisible(false);
    markIntroSeen();
  // Stop any intro audio/video that might continue playing after overlay hides
  stopIntroHighlight();
    return;
  }

  if (!force && !shouldRunIntro()) {
    setIntroVisible(false);
    return;
  }

  state.introRunning = true;
  state.introStartTs = performance.now();
  state.introFallbackMode = false;

  setIntroVisible(true);

  // Build tile montage from all videos across all groups.
  const videos = getAllVideosFlat();
  buildIntroTiles(videos);

  // Position highlight and begin cutting
  moveIntroHighlight();
  animateWandStroke();

  // Kick off tiles drift
  requestAnimationFrame(tickIntroTiles);

  // Cut interval (configurable)
  const cutOnce = () => {
    if (!state.introRunning) return;

    introFlashStrobe();
    pulseWand();
    moveIntroHighlight();

    // Percut motion blur “whip”
    const frame = els.introHighlightFrame;
    if (frame) {
      frame.style.setProperty("--cutTilt", `${rand(-2.8, 2.8).toFixed(2)}deg`);
      frame.classList.add("is-cut");
      setTimeout(() => frame.classList.remove("is-cut"), 170);
    }

    // swap highlight source
    const v = pick(videos);
    setIntroHighlightSrc(v);
  };

  // Prime
  cutOnce();

  const cutMs = () => rand(INTRO_CUT_MIN_MS, INTRO_CUT_MAX_MS);
  const scheduleNextCut = () => {
    if (!state.introRunning) return;
    state.introCutTimer = setTimeout(() => {
      cutOnce();
      scheduleNextCut();
    }, cutMs());
  };
  scheduleNextCut();

  // Planned exit around ~4600ms
  state.introExitTimer = setTimeout(() => exitIntro("planned"), INTRO_PLANNED_EXIT_SECONDS * 1000);

  // HARD FAILSAFE <= 5000ms
  state.introWatchdog = setTimeout(() => exitIntro("watchdog"), INTRO_WATCHDOG_SECONDS * 1000);

  // Click anywhere to enter
  const clickExit = () => exitIntro("click", true);
  els.introOverlay.addEventListener("click", clickExit, { once: true });
  els.introEnterBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    exitIntro("button", true);
  }, { once: true });
}

function exitIntro(reason = "", immediate = false) {
  if (!state.introRunning) return;
  state.introRunning = false;

  if (state.introCutTimer) clearTimeout(state.introCutTimer);
  if (state.introExitTimer) clearTimeout(state.introExitTimer);
  if (state.introWatchdog) clearTimeout(state.introWatchdog);

  markIntroSeen();
  // Stop any intro audio/video that might continue playing after overlay hides
  stopIntroHighlight();

  if (immediate) {
    // Immediate vanish on click (testing + snappy UX)
    els.introOverlay.classList.add("is-hidden");
    setIntroVisible(false);
    return;
  }

  // Soft fade for planned/watchdog exits
  els.introOverlay.classList.add("is-hidden");
  setTimeout(() => setIntroVisible(false), 380);
}

/* =========================
   Background Canvas Waves
========================= */

function setupCanvas() {
  const c = els.bgCanvas;
  if (!c) return null;
  const ctx = c.getContext("2d", { alpha: true });
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));

  function resize() {
    c.width = Math.floor(window.innerWidth * dpr);
    c.height = Math.floor(window.innerHeight * dpr);
    c.style.width = "100%";
    c.style.height = "100%";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", resize, { passive: true });
  resize();

  // Multi-sine “rollercoaster” palette that shifts hue
  let t0 = performance.now();

  function draw(now) {
    const w = window.innerWidth;
    const h = window.innerHeight;

    const motion = prefersReducedMotion ? 0.25 : 1;
    const dt = (now - t0) * 0.001 * motion;
    t0 = now;

    // Gentle fade for trails
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "rgba(0,0,0,0.14)";
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = "lighter";

    const baseHue = (now * 0.012 * motion) % 360;
    const clickBoost = now < state.bgClickHueBoostUntil ? 90 : 0;

    const layers = prefersReducedMotion ? 3 : 6;
    for (let i = 0; i < layers; i++) {
      const amp = (h * (0.06 + i * 0.018)) * (prefersReducedMotion ? 0.7 : 1);
      const freq = 0.006 + i * 0.0018;
      const speed = 0.55 + i * 0.12;

      const hue = (baseHue + i * 36 + clickBoost) % 360;
      const alpha = 0.045 + i * 0.008;

      ctx.beginPath();
      const yMid = h * (0.25 + i * 0.10);

      for (let x = 0; x <= w; x += 8) {
        const y =
          yMid +
          Math.sin((x * freq) + now * 0.0012 * speed) * amp +
          Math.sin((x * freq * 0.55) - now * 0.0010 * (speed * 0.9)) * (amp * 0.42);

        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      ctx.lineWidth = 2.2 + i * 0.35;
      ctx.strokeStyle = `hsla(${hue}, 95%, 62%, ${alpha})`;
      ctx.stroke();
    }

    requestAnimationFrame(draw);
  }

  requestAnimationFrame(draw);
  return ctx;
}

/* =========================
   Cursor-follow vars + click flash
========================= */

function bindCursorLight() {
  const root = document.documentElement;

  const setPos = (x, y) => {
    root.style.setProperty("--cx", `${x}px`);
    root.style.setProperty("--cy", `${y}px`);
  };

  window.addEventListener("pointermove", (e) => {
    setPos(e.clientX, e.clientY);
  }, { passive: true });

  window.addEventListener("pointerdown", () => {
    // Brief hue boost in canvas
    state.bgClickHueBoostUntil = performance.now() + 240;

    // And a little opacity kick in cursor light
    els.cursorLight?.classList?.add?.("flash");
    setTimeout(() => els.cursorLight?.classList?.remove?.("flash"), 180);
  }, { passive: true });
}

/* =========================
   App events
========================= */

function bindAppEvents() {
  els.searchInput.addEventListener("input", () => {
    state.query = els.searchInput.value || "";
    renderGrid();
  });

  els.compactToggle.addEventListener("change", () => {
    state.compact = !!els.compactToggle.checked;
    // Adjust columns via CSS var; media queries still override.
    document.documentElement.style.setProperty("--gridCols", state.compact ? "4" : "3");
    renderGrid();
  });
if (els.introAlwaysToggle) {
    els.introAlwaysToggle.addEventListener("change", () => {
      state.introAlways = !!els.introAlwaysToggle.checked;
      try { localStorage.setItem(INTRO_ALWAYS_KEY, state.introAlways ? "1" : "0"); } catch { }
      // If they enable always-run, clear "seen" so next refresh runs intro.
      if (state.introAlways) {
        try { localStorage.removeItem(INTRO_KEY); } catch { }
      }
    });
  }
}

/* =========================
   Init
========================= */


/* =========================
   Social Duo SVG seam fix
   - Ensures ONE clean diagonal seam (no double/black slash)
   - Each half owns its color on its side of the seam
========================= */
function setupSocialDuoStrokes(){
  const svgs = $$(".duoStroke");
  svgs.forEach((svgEl, i) => {
    const uid = `duo_${i}_${Math.random().toString(16).slice(2)}`;
    const polyA = "0,0 100,0 0,100";
    const polyB = "100,0 100,100 0,100";

    svgEl.innerHTML = `
      <defs>
        <clipPath id="${uid}_clipA">
          <polygon points="${polyA}" />
        </clipPath>
        <clipPath id="${uid}_clipB">
          <polygon points="${polyB}" />
        </clipPath>
      </defs>
      <polygon class="duoStroke__a" points="${polyA}" />
      <polygon class="duoStroke__b" points="${polyB}" />
      <line class="duoStroke__diagA" x1="0" y1="100" x2="100" y2="0" clip-path="url(#${uid}_clipA)" />
      <line class="duoStroke__diagB" x1="0" y1="100" x2="100" y2="0" clip-path="url(#${uid}_clipB)" />
    `;
  });
}

function init() {
  // Restore Intro Always setting (testing)
  try { state.introAlways = localStorage.getItem(INTRO_ALWAYS_KEY) === '1'; } catch { state.introAlways = false; }
  if (els.introAlwaysToggle) { els.introAlwaysToggle.checked = state.introAlways; }

  // Reduced motion: tone down cursor light intensity and skip intro
  if (prefersReducedMotion) {
    document.documentElement.style.setProperty("--introOpacity", "0");
  }

  renderGroups();
  updateHeroPills();
  renderGrid();
  bindAppEvents();
  bindModalEvents();
  bindCursorLight();
  setupCanvas();

  // Intro: run once per user, unless reduced motion
  if (shouldRunIntro()) {
    startIntro(false);
  } else {
    setIntroVisible(false);
  }
}

init();