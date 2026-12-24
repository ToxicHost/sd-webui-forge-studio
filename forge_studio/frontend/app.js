/**
 * Forge Studio — Standalone Frontend
 * by ToxicHost & Moritz
 *
 * Application shell: API communication, WebSocket progress,
 * UI state management, panel/tab interactions.
 *
 * The canvas engine (painting, layers, compositing) will be ported
 * from studio.js in a subsequent phase. This file is the shell it
 * plugs into.
 */

"use strict";

// Word Detail (owner, 2026-10-16): the Auto Detail Model dropdown's "Words…"
// entry. Never a detector name (a catalogue name is a file name), so it
// cannot collide with one.
const AD_WORDS = "__words__";
/** Show a slot's Words row when its Model is "Words…". */
function _syncADWordsRow(n) {
  const words = document.getElementById(`paramAD${n}Model`)?.value === AD_WORDS;
  const row = document.getElementById(`paramAD${n}WordsRow`);
  if (row) row.style.display = words ? "" : "none";
}

// ═══════════════════════════════════════════
// API CLIENT
// ═══════════════════════════════════════════

const API = {
  base: window.location.origin,

  // Read the response body once, then either surface the server's real
  // error message (the backend returns {"error": ...} on failures) or
  // parse the success payload — tolerating empty/non-JSON 200 bodies.
  _finish(method, path, r, text) {
    if (!r.ok) {
      let detail = "";
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.error) detail = String(parsed.error);
      } catch (_) {
        if (text && text.trim()) detail = text.trim().slice(0, 300);
      }
      throw new Error(`${method} ${path}: ${r.status}` + (detail ? ` — ${detail}` : ""));
    }
    if (!text || !text.trim()) return {};
    try { return JSON.parse(text); } catch (_) { return {}; }
  },

  async get(path) {
    const r = await fetch(this.base + path);
    const text = await r.text();
    return this._finish("GET", path, r, text);
  },

  async post(path, body) {
    const r = await fetch(this.base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    return this._finish("POST", path, r, text);
  },

  async delete(path) {
    const r = await fetch(this.base + path, { method: "DELETE" });
    const text = await r.text();
    return this._finish("DELETE", path, r, text);
  },

  // Resource endpoints
  models:          () => API.get("/studio/models"),
  samplers:        () => API.get("/studio/samplers"),
  schedulers:      () => API.get("/studio/schedulers"),
  upscalers:       () => API.get("/studio/upscalers"),
  loras:           () => API.get("/studio/loras"),
  cnModels:        () => API.get("/studio/cn_models"),
  cnPreprocessors: () => API.get("/studio/cn_preprocessors"),
  adModels:        () => API.get("/studio/ad_models"),

  // Actions
  generate:      (params) => API.post("/studio/generate", params),
  interrupt:     ()       => API.post("/studio/interrupt", {}),
  skip:          ()       => API.post("/studio/skip", {}),
  loadModel:     (title)  => API.post("/studio/load_model", { title }),
  refreshModels: ()       => API.post("/studio/refresh_models", {}),
  saveImage:     (params) => API.post("/studio/save_image", params),
  watermarks:    ()       => API.get("/studio/watermarks"),
  openWatermarksFolder: () => API.post("/studio/watermarks/open_folder", {}),
  unloadModel:   ()       => API.post("/studio/unload_model", {}),
  modelStatus:   ()       => API.get("/studio/model_status"),
  autoUnload:    (params) => API.post("/studio/auto_unload", params),
  vram:          ()       => API.get("/studio/vram"),

  // Auto-update
  checkUpdate:   ()       => API.get("/studio/api/check-update"),
  // U4: `edited` is the owner's answer ("replace" | "keep") when the update
  // changes files they edited.
  applyUpdate:   (edited) => API.post("/studio/api/update", edited ? { edited } : {}),
  updateStatus:  ()       => API.get("/studio/api/update-status"),

  // Live Painting
  liveStart:     (body)   => API.post("/studio/live/start", body || {}),
  liveStop:      (body)   => API.post("/studio/live/stop", body || {}),
  liveSubmit:    (params) => API.post("/studio/live/submit", params),
  liveStatus:    ()       => API.get("/studio/live/status"),

  // Workflow Profiles
  workflows:       ()        => API.get("/studio/workflows"),
  workflow:        (id)      => API.get("/studio/workflows/" + encodeURIComponent(id)),
  saveWorkflow:    (payload) => API.post("/studio/workflows", payload),
  deleteWorkflow:  (id)      => API.delete("/studio/workflows/" + encodeURIComponent(id)),

  // Studio-native dynamic prompts (wildcards + {a|b|c}). Folder mode/path
  // is server-side state; the per-generation enabled flag travels with
  // each /studio/generate request as `studio_dynamic_prompts_enabled`.
  dynPromptsConfig:    ()        => API.get("/studio/dynamic_prompts/config"),
  dynPromptsSetConfig: (payload) => API.post("/studio/dynamic_prompts/config", payload),
  dynPromptsSelectFolder: (folder) => API.post("/studio/dynamic_prompts/select_folder", { folder }),
  dynPromptsStatus:    ()        => API.get("/studio/dynamic_prompts/status"),
};


// ═══════════════════════════════════════════
// UTILITIES
// ═══════════════════════════════════════════

function _escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
}

// NaN-safe numeric read: `parseFloat("0") || fallback` treats 0 as missing because 0 is falsy.
function _num(id, fallback) {
  const v = parseFloat(document.getElementById(id)?.value);
  return isNaN(v) ? fallback : v;
}

/**
 * Copy text to the system clipboard. Resolves when copied, rejects when not.
 *
 * `navigator.clipboard` exists only in a secure context: Studio opened at
 * 127.0.0.1 or localhost has it, Studio opened by a network address (another
 * machine, a container's host IP) does not, and every bare
 * `navigator.clipboard.writeText` then threw before copying anything. (Copy
 * failures reported by a tester on Linux and the owner, 2026-10-15.) The old
 * `execCommand("copy")` route still works there, from a click.
 */
window.studioCopyText = function (text) {
  const value = String(text == null ? "" : text);
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard.writeText(value);
  }
  return new Promise((resolve, reject) => {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed"; area.style.opacity = "0"; area.style.pointerEvents = "none";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
    area.remove();
    if (ok) resolve(); else reject(new Error("The browser refused to copy."));
  });
};

/**
 * Apply parsed A1111 infotext parameters to UI fields.
 * Best-effort: sets whatever fields match, skips the rest.
 * `opts.keepSeed` leaves the Seed field alone (an image dropped onto the
 * canvas: the owner, 2026-10-15, "it shouldn't pull the seed").
 */
function _applyInfotextToUI(infotext, opts = {}) {
  if (!window.PngMetadata) return;
  const p = PngMetadata.parseInfotext(infotext);
  if (!p || !p.prompt) return;

  const _set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.value = val; };
  const _sel = (id, val) => {
    const el = document.getElementById(id);
    if (!el || val == null) return;
    // Try exact match first, then case-insensitive
    const opts = [...el.options];
    const exact = opts.find(o => o.value === val || o.textContent === val);
    if (exact) { el.value = exact.value; return; }
    const ci = opts.find(o => o.value.toLowerCase() === val.toLowerCase() || o.textContent.toLowerCase() === val.toLowerCase());
    if (ci) el.value = ci.value;
  };

  _set("paramPrompt", p.prompt);
  _set("paramNeg", p.negativePrompt);
  _set("paramSteps", p.steps);
  _set("paramCFG", p.cfgScale);
  _set("paramWidth", p.width);
  _set("paramHeight", p.height);
  if (p.seed > 0 && !opts.keepSeed) _set("paramSeed", p.seed);
  if (p.clipSkip) _set("paramClipSkip", p.clipSkip);

  _sel("paramSampler", p.sampler);
  _sel("paramScheduler", p.scheduleType);

  // Hires params
  if (p.hiresUpscaler) {
    _sel("paramUpscaler", p.hiresUpscaler);
    _set("paramHiresSteps", p.hiresSteps);
    _set("paramDenoise", p.denoisingStrength);
    _set("paramHiresScale", p.hiresUpscale);
  }

  // Which weights the reused picture was made with (EM1). Every reuse of
  // parameters lands here, so this is where the owner's rule lives.
  AnimaEmphasis.fromReusedInfotext(p);
  // KR1. Made with Klein references: say so, and bring the max side back.
  KleinReferences.fromReusedInfotext(p);
  // MH2. Made with a Refiner: bring it back, with its switch step.
  Refiner.fromReusedInfotext(p);

  console.log("[Studio] Applied infotext params:", Object.keys(p).join(", "));
}


// ═══════════════════════════════════════════
// ANIMA EMPHASIS MODE (EM1)
// ═══════════════════════════════════════════
//
// On Anima, Studio runs weights its own way by default ("Studio": the prompt
// read as one piece, BREAK dropped, and weights that change how strongly a
// word attends). "Neo-compatible" is Neo's own behaviour, bit-exact: the only
// way to reproduce a weighted image made elsewhere, or made in Studio before
// this mode existed. The owner's decisions, 2026-10-11; research in
// Evidence/anima-weights-2026-10-11, source review EM1-anima-emphasis.md.
//
// The page names "neo" in exactly one case, the owner's rule: REUSING a
// picture whose prompt has weights or BREAK and whose metadata does not say
// "Emphasis: Studio" (Neo, Forge and A1111 write "Original", or nothing at
// all for their default). A chip says so, and one click returns to Studio.
// An unweighted prompt makes the same picture in both modes, so it never
// switches anything.
const AnimaEmphasis = {
  // null = the owner's default ("studio"); "neo" = Neo-compatible.
  mode: null,

  isAnima() { return (window.State?._currentModelArch || "") === "cosmos"; },

  // Weights or BREAK, read as Neo's `uses_emphasis` does plus BREAK: an
  // unescaped bracket, or BREAK as a word. Generous on purpose -- a false
  // "weighted" only ever chooses the mode that reproduces the old picture.
  usesWeightsOrBreak(text) {
    const t = String(text || "");
    return /(^|[^\\])[([]/.test(t) || /\bBREAK\b/.test(t);
  },

  fromReusedInfotext(parsed) {
    if (!parsed) return;
    const weighted = this.usesWeightsOrBreak(parsed.prompt)
      || this.usesWeightsOrBreak(parsed.negativePrompt);
    this.set(weighted && parsed.emphasis !== "Studio" ? "neo" : null);
  },

  set(mode) {
    this.mode = mode === "neo" ? "neo" : null;
    this.render();
    _refreshTokenCountSoon();
  },

  // Sent only when it says something: absent is the owner's default, so a
  // fresh page sends exactly what it sent before this existed.
  requestField() { return this.mode ? { anima_emphasis: this.mode } : {}; },

  render() {
    const chip = document.getElementById("animaEmphasisChip");
    if (!chip) return;
    chip.hidden = this.mode !== "neo";
    if (chip.hidden) { chip.textContent = ""; return; }
    chip.textContent = "";
    const label = document.createElement("span");
    label.textContent = _i18n("anima.emphasis.neoChip", "Neo-compatible weights");
    label.title = _i18n("anima.emphasis.neoChipTitle",
      "Anima: this reused picture was made without Studio weights, so its weights run the old way to reproduce it. Unweighted prompts are the same either way.");
    const back = document.createElement("button");
    back.type = "button";
    back.className = "anima-emphasis-back";
    back.textContent = _i18n("anima.emphasis.useStudio", "Use Studio weights");
    back.addEventListener("click", () => this.set(null));
    chip.append(label, back);
  },

  // A finished Anima job whose Studio weights fell back says why (the owner's
  // decision 3: prompt editing, AND, or a separate Hires prompt).
  noticeFrom(metadata) {
    if (!metadata || metadata.anima_emphasis_requested !== "studio") return;
    if (metadata.anima_emphasis_effective !== "neo" || !metadata.anima_emphasis_reason) return;
    showToast(_i18n("anima.emphasis.fellBack", "Anima weights ran Neo-compatible for this image: {reason}.",
      { reason: metadata.anima_emphasis_reason }), "info");
  },
};
window.AnimaEmphasis = AnimaEmphasis;


// ═══════════════════════════════════════════
// KLEIN REFERENCE IMAGES (KR1)
// ═══════════════════════════════════════════
//
// FLUX.2 Klein conditions on extra pictures -- "the character from image 1
// wearing the dress from image 2". The server encodes each one into the
// engine's reference latents the way Neo's ImageStitch does, before the
// prompt is conditioned, and clears them after the job.
// Evidence/source-review/KR1-klein-reference-images.md.
//
// Shown only while the selected checkpoint's header says Klein, or cannot be
// read at all (GGUF, diffusers layout: the page's fail-open rule; the server
// refuses by name if the loaded model is not Klein). Hidden means nothing is
// sent, so a job on any other model is byte-identical to one made before.
const KleinReferences = {
  MAX: 4,
  // Neo's ImageStitch "Maximum Side Length": default 1024, slider to 2048.
  // Each reference is KEPT here at up to the slider's top, and sent at the
  // chosen side, so changing the setting never needs the picture re-added
  // and the request body only carries what the server will use.
  DEFAULT_SIDE: 1024,
  KEEP_SIDE: 2048,
  THUMB_SIDE: 192,
  items: [],      // { source: <canvas>, thumb, origin, sent: {side, asset} }
  available: false,
  _bound: false,

  // The checkpoint check's verdict, from `restoreTextEncoderForModel`.
  fromCheck(check) {
    const arch = (check && check.arch) || "unknown";
    this.available = !!check && (check.references === true || arch === "unknown");
  },

  shown() {
    let showAll = false;
    try { showAll = _archShowAll(); } catch (_) { /* boot order */ }
    return this.available || showAll;
  },

  sync() {
    const section = document.getElementById("referenceImagesSection");
    if (section) section.style.display = this.shown() ? "" : "none";
    this.render();
  },

  maxSide() {
    const v = parseInt(document.getElementById("referenceMaxSide")?.value, 10);
    return v > 0 ? v : this.DEFAULT_SIDE;
  },

  // Sent only when the slot is showing and holds something; the side only
  // when it is not Neo's default, so a default job carries no extra field.
  requestField() {
    if (!this.shown() || !this.items.length) return {};
    const side = this.maxSide();
    const field = { reference_images: this.items.map(item => ({ ...this._asset(item, side) })) };
    if (side !== this.DEFAULT_SIDE) field.reference_max_side = side;
    return field;
  },

  // The picture at `side`, encoded once per side. WebP keeps transparency and
  // stays small; a browser that cannot encode it answers PNG, and the media
  // type follows what actually came back.
  _asset(item, side) {
    if (item.sent && item.sent.side === side) return item.sent.asset;
    const canvas = this._scaled(item.source, side);
    const dataUrl = canvas.toDataURL("image/webp", 0.95);
    const mediaType = dataUrl.slice(5, dataUrl.indexOf(";")) || "image/png";
    const asset = { data_url: dataUrl, media_type: mediaType,
                    width: canvas.width, height: canvas.height, origin: item.origin };
    item.sent = { side, asset };
    return asset;
  },

  _scaled(source, side) {
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    const scale = Math.min(1, side / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  },

  bind() {
    if (this._bound) return;
    this._bound = true;
    const fileBtn = document.getElementById("referenceAddFileBtn");
    const fileInput = document.getElementById("referenceFileInput");
    const layerSelect = document.getElementById("referenceLayerSelect");
    const sideSelect = document.getElementById("referenceMaxSide");
    fileBtn?.addEventListener("click", () => {
      if (this._full()) return;
      fileInput?.click();
    });
    fileInput?.addEventListener("change", async () => {
      const files = Array.from(fileInput.files || []);
      fileInput.value = "";
      await this._addFiles(files);
    });
    // Filled when the owner opens it, so the list is the canvas as it is now.
    const refill = () => this._fillLayerOptions(layerSelect);
    layerSelect?.addEventListener("focus", refill);
    layerSelect?.addEventListener("mousedown", refill);
    layerSelect?.addEventListener("change", () => {
      const id = layerSelect.value;
      layerSelect.value = "";
      if (id) this._addLayer(id);
    });
    // Remembered with the rest of the panel's own state.
    try {
      const saved = parseInt(_readPanelUi().reference_max_side, 10);
      if (sideSelect && [...sideSelect.options].some(o => parseInt(o.value, 10) === saved)) {
        sideSelect.value = String(saved);
      }
    } catch (_) { /* preferences not loaded: the default stands */ }
    sideSelect?.addEventListener("change", () => {
      const ui = _readPanelUi();
      ui.reference_max_side = this.maxSide();
      window.Prefs?.set("panel_ui", ui);
    });
    this._bindDrop(document.getElementById("referenceImagesSection"));
    this.sync();
  },

  // Files from the desktop, or a picture dragged from this page -- a result
  // or a Gallery thumbnail, which carry their address as `text/uri-list`.
  // Only this server's own addresses are fetched: a page never pulls a
  // picture from somewhere the owner did not choose to upload from.
  _bindDrop(zone) {
    if (!zone) return;
    const accepts = e => {
      const types = Array.from(e.dataTransfer?.types || []);
      return types.includes("Files") || types.includes("text/uri-list");
    };
    let depth = 0;
    zone.addEventListener("dragenter", e => {
      if (!accepts(e)) return;
      e.preventDefault();
      depth += 1;
      zone.classList.add("ref-drop-over");
    });
    zone.addEventListener("dragover", e => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    });
    zone.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (!depth) zone.classList.remove("ref-drop-over");
    });
    zone.addEventListener("drop", async e => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      zone.classList.remove("ref-drop-over");
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length) {
        await this._addFiles(files);
        return;
      }
      const url = (e.dataTransfer.getData("text/uri-list") || "").split("\n")
        .map(line => line.trim()).find(line => line && !line.startsWith("#"));
      if (url) await this._addUrl(url);
    });
  },

  async _addFiles(files) {
    for (const file of files) {
      if (this._full()) break;
      if (file.type && !file.type.startsWith("image/")) continue;
      try {
        const image = await this._imageFromBlob(file);
        this._add(image, "upload");
      } catch (_) {
        showToast(_i18n("ui.references.readFailed",
          "That file could not be read as an image."), "error");
      }
    }
  },

  async _addUrl(raw) {
    if (this._full()) return;
    let url;
    try { url = new URL(raw, window.location.href); } catch (_) { url = null; }
    if (!url || url.origin !== window.location.origin) {
      showToast(_i18n("ui.references.dropForeign",
        "Only files and pictures from Studio can be dropped here."), "info");
      return;
    }
    try {
      const response = await fetch(url.href, { credentials: "same-origin" });
      if (!response.ok) throw new Error(String(response.status));
      const image = await this._imageFromBlob(await response.blob());
      this._add(image, "upload");
    } catch (_) {
      showToast(_i18n("ui.references.readFailed",
        "That file could not be read as an image."), "error");
    }
  },

  _full() {
    if (this.items.length < this.MAX) return false;
    showToast(_i18n("ui.references.full", "Klein takes up to {max} reference images.",
      { max: this.MAX }), "info");
    return true;
  },

  _imageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
      image.src = url;
    });
  },

  _fillLayerOptions(select) {
    if (!select) return;
    const layers = (window.StudioCore?.state?.layers || [])
      .filter(L => L && L.canvas && L.type !== "adjustment");
    const first = select.options[0];
    select.textContent = "";
    if (first) select.appendChild(first);
    layers.slice().reverse().forEach(L => {
      const option = document.createElement("option");
      option.value = String(L.id);
      option.textContent = L.name || _i18n("ui.references.layerName", "Layer {id}", { id: L.id });
      select.appendChild(option);
    });
  },

  // The layer's painted area only: a cut-out on a transparent layer is sent
  // as the cut-out, and the server flattens its transparency the way Neo does.
  _addLayer(id) {
    if (this._full()) return;
    const L = (window.StudioCore?.state?.layers || []).find(l => String(l.id) === String(id));
    const bounds = L && L.ctx ? window.StudioCore.getLayerContentBounds(L) : null;
    if (!bounds) {
      showToast(_i18n("ui.references.layerEmpty", "That layer is empty."), "info");
      return;
    }
    const crop = document.createElement("canvas");
    crop.width = bounds.w;
    crop.height = bounds.h;
    crop.getContext("2d").drawImage(L.canvas, bounds.x, bounds.y, bounds.w, bounds.h,
      0, 0, bounds.w, bounds.h);
    this._add(crop, "canvas");
  },

  _add(source, origin) {
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    if (this._full() || !width || !height) return;
    const kept = this._scaled(source, this.KEEP_SIDE);
    this.items.push({
      source: kept,
      thumb: this._scaled(kept, this.THUMB_SIDE).toDataURL("image/png"),
      origin,
      sent: null,
    });
    this.render();
  },

  remove(index) {
    this.items.splice(index, 1);
    this.render();
  },

  // A reused picture made with references says so: the pictures themselves
  // are not stored, so the owner adds them again. Its max side comes back.
  fromReusedInfotext(parsed) {
    const count = parseInt(parsed && parsed.referenceImages, 10);
    if (!(count > 0)) return;
    const side = parseInt(parsed.referenceMaxSide, 10);
    const select = document.getElementById("referenceMaxSide");
    const wanted = side > 0 ? side : this.DEFAULT_SIDE;
    if (select && [...select.options].some(o => parseInt(o.value, 10) === wanted)) {
      select.value = String(wanted);
    }
    showToast(_i18n("ui.references.reused",
      "This picture was made with {n} reference image(s). Add them again under Reference Images.",
      { n: count }), "info");
  },

  render() {
    const slots = document.getElementById("referenceSlots");
    const count = document.getElementById("referenceCount");
    const drop = document.getElementById("referenceDropZone");
    if (count) count.textContent = this.items.length ? `${this.items.length}/${this.MAX}` : "";
    if (drop) drop.hidden = this.items.length >= this.MAX;
    if (!slots) return;
    slots.textContent = "";
    this.items.forEach((item, index) => {
      const slot = document.createElement("div");
      slot.className = "ref-slot";
      const image = document.createElement("img");
      image.src = item.thumb;
      image.alt = _i18n("ui.references.slot", "Reference {n}", { n: index + 1 });
      const number = document.createElement("span");
      number.className = "ref-num";
      number.textContent = String(index + 1);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "ref-remove";
      remove.textContent = "×";
      const label = _i18n("ui.references.remove", "Remove reference {n}", { n: index + 1 });
      remove.title = label;
      remove.setAttribute("aria-label", label);
      remove.addEventListener("click", () => this.remove(index));
      slot.append(image, number, remove);
      slots.appendChild(slot);
    });
  },
};
window.KleinReferences = KleinReferences;


// ═══════════════════════════════════════════
// CONTROLNET (CN1)
// ═══════════════════════════════════════════
//
// Three units, run on the server by Neo's own ControlNet
// (forge_headless/controlnet_port.py). Evidence/source-review/CN1-controlnet.md.
//
// Gated on the selected checkpoint's header, like KleinReferences: SD 1.5,
// SDXL and Anima (Cosmos) take ControlNet, and a header that cannot be read
// fails open (the server refuses by name). On FLUX.2 Klein, which has no
// ControlNet, a unit's map can be handed to the Reference Images instead --
// BFL's documented way to steer FLUX.2 by pose or layout. Any other model is
// told it cannot use it, and nothing is sent.
const ControlNetPanel = {
  UNITS: [1, 2, 3],
  CONTROL_ARCHES: ["sd15", "sdxl", "cosmos", "unknown"],
  // Asked again until the server has its list: every 2 s at first, backing
  // off to every 30 s. No limit, so a slow first start never leaves the
  // panel stuck at "None" until a reload.
  RETRY_MS: 2000,
  RETRY_MAX_MS: 30000,
  catalogue: {},     // preprocessor name -> Neo's entry (tags, sliders, needs_model)
  uploads: {},       // unit -> WebP data URL
  mode: "control",   // "control" | "klein" | "none"
  _retries: 0,
  _retry: null,
  _bound: false,

  _el(id) { return document.getElementById(id); },
  _checked(id) { return !!this._el(id)?.classList.contains("checked"); },

  // The checkpoint check's verdict, from `restoreTextEncoderForModel`.
  fromCheck(check) {
    const arch = (check && check.arch) || "unknown";
    this.arch = arch;
    // ST5. Stage units follow the model family: every time it is known, not
    // only when it changes -- a session that starts on SDXL with a unit
    // remembered on Anima's adapter must be put right too (seen live,
    // 2026-11-08).
    setTimeout(() => this.UNITS.forEach(n => {
      if (this._el(`paramCN${n}Source`)?.value === "Stage") this._toStage(n);
    }), 0);
    if (check && check.references === true) this.mode = "klein";
    else this.mode = this.CONTROL_ARCHES.includes(arch) ? "control" : "none";
    this.sync();
  },

  sync() {
    const note = this._el("cnFamilyNote");
    if (note) {
      const text = this.mode === "klein"
        ? _i18n("ui.controlnet.kleinNote",
          "Klein has no ControlNet. Preview a unit's map and add it to Reference Images, then say in the prompt which image to follow, e.g. \"match the pose from image 2\".")
        : this.mode === "none"
          ? _i18n("ui.controlnet.unsupported",
            "ControlNet works with SD 1.5, SDXL and Anima models. The selected model cannot use it, so these units are not sent.")
          : "";
      note.textContent = text;
      note.hidden = !text;
    }
    this.UNITS.forEach(n => this._syncUnit(n, false));
  },

  // Lists. Preprocessors come from Neo's registry, which exists once the
  // engine is up; until then the server answers `loading` and this asks
  // again, so a page opened during startup fills in by itself.
  async loadLists() {
    const [models, procs] = await Promise.all([
      API.cnModels().catch(() => [{ name: "None", model_id: "" }]),
      API.cnPreprocessors().catch(() => [{ name: "None", loading: true }]),
    ]);
    this._fillModels(Array.isArray(models) ? models : []);
    this._fillPreprocessors(Array.isArray(procs) ? procs : []);
    clearTimeout(this._retry);
    const loading = !Array.isArray(procs) || procs.some(p => p && p.loading);
    if (loading) {
      const wait = Math.min(this.RETRY_MAX_MS, this.RETRY_MS * 2 ** Math.min(this._retries, 4));
      this._retries += 1;
      this._retry = setTimeout(() => this.loadLists(), wait);
    } else {
      this._retries = 0;
    }
  },

  _fill(select, entries, valueOf, labelOf) {
    if (!select) return;
    const keep = select.value;
    select.textContent = "";
    entries.forEach(entry => {
      const option = document.createElement("option");
      option.value = valueOf(entry);
      option.textContent = labelOf(entry);
      select.appendChild(option);
    });
    if ([...select.options].some(o => o.value === keep)) select.value = keep;
  },

  _fillModels(models) {
    this.UNITS.forEach(n => {
      const select = this._el(`paramCN${n}Model`);
      this._fill(select, models, m => String(m.model_id || ""),
        m => (m.model_id ? m.name : _i18n("ui.controlnet.noModel", "None")));
      // ON3: only "None" -- say why there is nothing to pick.
      if (select && !models.some(m => m && m.model_id)) {
        const note = document.createElement("option");
        note.disabled = true;
        note.value = "";
        note.textContent = studioEmptyListText("controlnet", "empty.kind.controlnet", "ControlNet models");
        select.appendChild(note);
      }
      window.StudioSearchableSelect?.attach(select, {
        placeholder: _i18n("ui.controlnet.pickModel", "— Select ControlNet model —"),
        searchPlaceholder: _i18n("ui.controlnet.filterModels", "Filter models…"),
      });
    });
  },

  _fillPreprocessors(procs) {
    this.catalogue = {};
    procs.forEach(p => { if (p && p.name) this.catalogue[p.name] = p; });
    this.UNITS.forEach(n => {
      const select = this._el(`paramCN${n}Module`);
      // A preprocessor whose Python package this install lacks is listed,
      // greyed, with the package it needs, rather than offered to fail.
      // Likewise one Studio withholds, with the server's reason as its title.
      const needs = p => (Array.isArray(p.needs) && p.needs.length ? p.needs.join(", ") : "");
      this._fill(select, procs.filter(p => p && p.name), p => p.name,
        p => (p.withheld ? _i18n("ui.controlnet.withheld", "{name} (not available)", { name: p.name })
          : needs(p) ? _i18n("ui.controlnet.needsPackage", "{name} (needs {packages})",
            { name: p.name, packages: needs(p) }) : p.name));
      [...(select?.options || [])].forEach(option => {
        const entry = this.catalogue[option.value] || {};
        option.disabled = !!(entry.withheld || needs(entry));
        if (entry.withheld) option.title = entry.withheld;
      });
      window.StudioSearchableSelect?.attach(select, {
        placeholder: _i18n("ui.controlnet.pickPreprocessor", "— Select preprocessor —"),
        searchPlaceholder: _i18n("ui.controlnet.filterPreprocessors", "Filter preprocessors…"),
      });
      this._syncUnit(n, false);
    });
  },

  // A unit's controls follow its preprocessor, as Forge's do: the two sliders
  // take its labels and ranges (or hide), the model list is off when it needs
  // no model, and `reset` puts each value back to its default.
  _syncUnit(n, reset) {
    const entry = this.catalogue[this._el(`paramCN${n}Module`)?.value || "None"];
    const model = this._el(`paramCN${n}Model`);
    if (model) model.disabled = !!entry && entry.needs_model === false;
    [["A", "slider_1"], ["B", "slider_2"]].forEach(([letter, key]) => {
      const slider = (entry && entry[key]) || {};
      const cell = this._el(`cnThr${letter}Cell${n}`);
      const label = this._el(`cnThr${letter}Label${n}`);
      const input = this._el(`paramCN${n}Thr${letter}`);
      if (cell) cell.hidden = !slider.visible;
      if (label && slider.label) label.textContent = slider.label;
      if (input && slider.visible) {
        if (slider.minimum !== undefined) input.dataset.min = slider.minimum;
        if (slider.maximum !== undefined) input.dataset.max = slider.maximum;
        if (slider.step !== undefined) input.dataset.step = slider.step;
        if (reset && slider.value !== undefined) input.value = slider.value;
      }
    });
    const res = (entry && entry.resolution) || {};
    const resInput = this._el(`paramCN${n}Res`);
    // A new preprocessor shows its own default resolution, and that default
    // is Neo's to apply (-1) until the owner sets one.
    if (resInput && reset && res.value !== undefined) {
      resInput.value = res.value;
      delete resInput.dataset.ownerSet;
    }
    const mode = this._el(`paramCN${n}Mode`);
    if (mode) mode.disabled = !!entry && entry.control_mode === false;
    const upload = this._el(`cnUpload${n}`);
    if (upload) upload.hidden = this._el(`paramCN${n}Source`)?.value !== "Upload";
    const stage = this._el(`cnStage${n}`);
    const onStage = this._el(`paramCN${n}Source`)?.value === "Stage";
    if (stage) stage.hidden = !onStage;
    // ST5c. Stage's map is already finished: a preprocessor would re-read it
    // (OpenPose finds no person in sticks; a depth estimator turns them into
    // lines), as the owner's first SDXL runs did. Locked to None on Stage.
    const module = this._el(`paramCN${n}Module`);
    if (module) {
      if (onStage && module.value !== "None") {
        module.value = "None";
        module.dispatchEvent(new Event("change", { bubbles: true }));
      }
      module.disabled = onStage;
      module.title = onStage ? _i18n("ui.controlnet.stageNoPreprocessor",
        "Stage sends a finished map, so this unit uses no preprocessor. Choose what Stage draws with Map.") : "";
    }
    const klein = this._el(`cnKleinBtn${n}`);
    if (klein) klein.hidden = this.mode !== "klein";
  },

  bind() {
    if (this._bound) return;
    this._bound = true;
    this.UNITS.forEach(n => {
      this._el(`paramCN${n}Module`)?.addEventListener("change", () => this._syncUnit(n, true));
      this._el(`paramCN${n}Source`)?.addEventListener("change", () => {
        if (this._el(`paramCN${n}Source`)?.value === "Stage") this._toStage(n);
        this._syncUnit(n, false);
      });
      this._el(`cnStageBtn${n}`)?.addEventListener("click", () => window.StudioStage?.open());
      this._el(`cnStageGet${n}`)?.addEventListener("click", () => this._getPoseModel(n));
      // ST5. Choosing Depth by hand: depth carries the mannequin's build as well
      // as its pose, so a unit still at full strength starts gentler.
      this._el(`cnStageMap${n}`)?.addEventListener("change", () => {
        if (this._stageMap(n) === "depth") {
          const weight = this._el(`paramCN${n}Weight`), end = this._el(`paramCN${n}End`);
          if (weight && parseFloat(weight.value) === 1) weight.value = "0.45";
          if (end && parseFloat(end.value) === 1) end.value = "0.5";
        }
        if (this._el(`paramCN${n}Source`)?.value === "Stage") this._toStage(n);
        window.StudioStage?.ensureReady?.().then(() => { this._watchStage(); this._stageRefresh?.(); }, () => {});
      });
      // The owner's resolution, or a restored workflow's (restores fire
      // `input`/`change`), is sent; an untouched one is Neo's default.
      const res = this._el(`paramCN${n}Res`);
      ["input", "change"].forEach(type => res?.addEventListener(type, () => {
        res.dataset.ownerSet = "1";
      }));
      this._el(`checkCN${n}PP`)?.addEventListener("click", e => {
        e.stopPropagation();
        e.currentTarget.classList.toggle("checked");
      });
      const input = this._el(`cnUploadInput${n}`);
      this._el(`cnUploadBtn${n}`)?.addEventListener("click", () => input?.click());
      input?.addEventListener("change", async () => {
        const file = input.files?.[0];
        input.value = "";
        if (file && file.type.startsWith("image/")) await this._setUpload(n, file);
      });
      this._el(`cnUploadClear${n}`)?.addEventListener("click", () => this._setUpload(n, null));
      this._el(`cnPreviewBtn${n}`)?.addEventListener("click", () => this.preview(n));
      this._el(`cnKleinBtn${n}`)?.addEventListener("click", () => this.toKlein(n));
    });
    this.sync();
    // A unit restored on Stage (a remembered session) loads the figure now.
    if (this.UNITS.some(n => this._el(`paramCN${n}Source`)?.value === "Stage")) {
      window.StudioStage?.ensureReady?.().catch(() => {});
      this._watchStage();
    }
  },

  // WebP keeps transparency and stays small; the server flattens it onto
  // white as the Extension does. At most MAX_SIDE on the long side, as Klein's
  // references are kept: Neo resizes the map to the job's size anyway, and
  // three full-size photos would push the job past the request's size limit.
  MAX_SIDE: 2048,
  _encode(source) {
    return KleinReferences._scaled(source, this.MAX_SIDE).toDataURL("image/webp", 0.95);
  },

  async _setUpload(n, file) {
    const thumb = this._el(`cnUploadThumb${n}`);
    const clear = this._el(`cnUploadClear${n}`);
    const button = this._el(`cnUploadBtn${n}`);
    if (!file) {
      delete this.uploads[n];
      if (thumb) { thumb.removeAttribute("src"); thumb.hidden = true; }
      if (clear) clear.hidden = true;
      if (button) button.textContent = _i18n("actions.chooseImage", "Choose Image...");
      return;
    }
    try {
      const image = await KleinReferences._imageFromBlob(file);
      this.uploads[n] = this._encode(image);
    } catch (_) {
      showToast(_i18n("ui.references.readFailed", "That file could not be read as an image."), "error");
      return;
    }
    if (thumb) { thumb.src = this.uploads[n]; thumb.hidden = false; }
    if (clear) clear.hidden = false;
    if (button) button.textContent = file.name.length > 20 ? file.name.slice(0, 17) + "..." : file.name;
  },

  // The unit's own picture, or null for "the canvas" -- which the server
  // reads as the operation's source image, Neo's behaviour for a unit
  // without one. An Upload with nothing chosen reads the canvas too, as the
  // Extension's did.
  _ownImage(n) {
    const source = this._el(`paramCN${n}Source`)?.value || "Canvas";
    if (source === "Upload") return this.uploads[n] || null;
    if (source === "Active Layer") {
      const layer = window.StudioCore?.activeLayer?.();
      return layer && layer.canvas ? this._encode(layer.canvas) : null;
    }
    if (source === "Stage") {
      const map = window.StudioStage?.renderMap?.(
        parseInt(this._el("paramWidth")?.value, 10) || 1024,
        parseInt(this._el("paramHeight")?.value, 10) || 1024,
        this._stageMap(n));
      // F1. PNG, not WebP: lossy WebP halves colour resolution, and the
      // sticks' colours are their meaning. Exactly the pixels Stage drew.
      return map ? KleinReferences._scaled(map, this.MAX_SIDE).toDataURL("image/png") : null;
    }
    return null;
  },

  // ST1. A unit switched to Stage: the map is already a finished control
  // picture, so no preprocessor, and on Anima the 3D-pose adapter it was made
  // for, when that file is in the ControlNet folder. Stage starts loading now,
  // so the map is ready by the time Generate asks for it.
  _toStage(n) {
    const module = this._el(`paramCN${n}Module`);
    if (module && module.value !== "None") {
      module.value = "None";
      module.dispatchEvent(new Event("change", { bubbles: true }));
    }
    // ST5. The map starts from the model family: the shaded figure for Anima's
    // 3D-pose adapter; OpenPose sticks for SD 1.5 and SDXL. Set only when the
    // family changes (or an SD unit is first seen on the figure), never over
    // the owner's own choice: Anima has lllite depth and pose models too, and
    // a reset here snapped every pick back to the figure (owner, 2026-11-08).
    const mapSelect = this._el(`cnStageMap${n}`);
    const family = this.arch === "cosmos" ? "anima" : "sd";
    if (mapSelect && mapSelect.dataset.family !== family) {
      const first = !mapSelect.dataset.family;
      mapSelect.dataset.family = family;
      if (family === "anima" && !first) mapSelect.value = "mesh";
      else if (family === "sd" && mapSelect.value === "mesh") mapSelect.value = "pose";
    }
    // No sticks on Anima: its pose adapter (anima-lllite-pose) did not follow
    // a pose at any weight, even from a real DWPose map (E0 run c, 2026-11-07).
    const sticks = mapSelect?.querySelector('option[value="pose"]');
    if (sticks) {
      sticks.disabled = family === "anima";
      sticks.title = family === "anima" ? _i18n("ui.controlnet.stageNoSticksAnima",
        "Anima's pose model does not follow sticks. Use 3D figure or Depth.") : "";
      if (sticks.disabled && mapSelect.value === "pose") mapSelect.value = "mesh";
    }
    const model = this._el(`paramCN${n}Model`);
    const pick = pattern => {
      const found = [...(model?.options || [])].find(o => pattern.test(o.textContent || ""));
      if (found && model.value !== found.value) {
        model.value = found.value;
        model.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return found;
    };
    if (model && this.arch === "cosmos") {
      // The figure goes to the 3D-pose adapter; depth to Anima's own depth
      // model (anima-lllite-depth), when present.
      if (this._stageMap(n) === "depth") {
        this._offerPoseModel(n, false);
        pick(/anima.*depth/i);
      } else this._offerPoseModel(n, !pick(/anima_3dpose(?!_outline)/i));
    } else if (model) {
      this._offerPoseModel(n, false);
      // A Union model takes both kinds; otherwise one made for this kind.
      // Never an Anima model here: "anima_3dpose" contains "pose".
      const kind = this._stageMap(n) === "depth" ? /depth/i : /openpose|pose/i;
      const fits = text => !/anima/i.test(text) && (/union/i.test(text) || kind.test(text));
      if (!fits(model.selectedOptions?.[0]?.textContent || "")) {
        const options = [...model.options];
        const found = options.find(o => !/anima/i.test(o.textContent || "") && /union/i.test(o.textContent || ""))
          || options.find(o => fits(o.textContent || ""));
        if (found) {
          model.value = found.value;
          model.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    }
    window.StudioStage?.ensureReady?.().catch(() => {
      showToast(_i18n("ui.controlnet.stageFailed", "Stage could not load its figure. The console names the reason."), "error");
    });
    this._watchStage();
  },

  // ST5. What a Stage unit sends: "mesh", "pose" or "depth".
  _stageMap(n) {
    const value = this._el(`cnStageMap${n}`)?.value;
    return value === "pose" || value === "depth" ? value : "mesh";
  },

  // ST5. A Union ControlNet learns the map's kind from the unit, since a
  // Stage map has no preprocessor to say it (Neo's convert_control_type).
  _stageControlType(n) {
    if (this._el(`paramCN${n}Source`)?.value !== "Stage") return "";
    return { pose: "OpenPose", depth: "Depth" }[this._stageMap(n)] || "";
  },

  // ST1c. On Anima without the 3D pose model, the unit offers to fetch it.
  // Studio goes online only on this press; the file's licence is in the
  // Codex's Licensing entry, which the note points to.
  _offerPoseModel(n, missing) {
    const get = this._el(`cnStageGet${n}`);
    const note = this._el(`cnStageNote${n}`);
    if (get) get.hidden = !missing;
    if (note) {
      note.hidden = !missing;
      note.textContent = missing ? _i18n("ui.controlnet.poseModelNote",
        "On Anima, Stage's figures need the 3D pose model (anima_3dpose_6200, 51 MB). It is free to use for non-commercial work: see Licensing in the Codex.") : "";
    }
  },

  async _getPoseModel(n) {
    const get = this._el(`cnStageGet${n}`);
    const label = get?.textContent;
    if (get) get.disabled = true;
    try {
      let status = await API.post("/studio/stage/pose_model", {});
      while (status && status.state === "downloading") {
        if (get) {
          get.textContent = _i18n("ui.controlnet.poseModelProgress", "Downloading… {got} of {total} MB",
            { got: Math.round(status.received / 1048576), total: Math.round(status.total / 1048576) });
        }
        await new Promise(r => setTimeout(r, 1000));
        status = await API.get("/studio/stage/pose_model");
      }
      if (status && status.state === "failed") throw new Error(status.error);
      await this.loadLists();
      this.UNITS.forEach(u => { if (this._el(`paramCN${u}Source`)?.value === "Stage") this._toStage(u); });
      showToast(_i18n("ui.controlnet.poseModelReady", "The 3D pose model is in your ControlNet folder."), "success");
    } catch (error) {
      showToast((error && error.message) || _i18n("ui.controlnet.poseModelFailed", "The 3D pose model could not be downloaded."), "error");
    } finally {
      if (get) { get.disabled = false; get.textContent = label; }
    }
  },

  // The unit's thumbnail follows the scene.
  _watchStage() {
    if (this._stageWatched || !window.StudioStage) return;
    this._stageWatched = true;
    let timer = 0;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const w = parseInt(this._el("paramWidth")?.value, 10) || 1024;
        const h = parseInt(this._el("paramHeight")?.value, 10) || 1024;
        const scale = 96 / Math.max(w, h);
        this.UNITS.forEach(n => {
          const thumb = this._el(`cnStageThumb${n}`);
          if (!thumb || this._el(`paramCN${n}Source`)?.value !== "Stage") return;
          const map = window.StudioStage.renderMap(w * scale, h * scale, this._stageMap(n));
          if (map) { thumb.src = map.toDataURL("image/png"); thumb.hidden = false; }
        });
      }, 250);
    };
    this._stageRefresh = refresh;
    window.StudioStage.onChange(refresh);
    window.StudioStage.ensureReady?.().then(refresh, () => {});
  },

  _number(id, fallback) {
    const value = parseFloat(this._el(id)?.value);
    return Number.isFinite(value) ? value : fallback;
  },

  _settings(n) {
    const entry = this.catalogue[this._el(`paramCN${n}Module`)?.value || "None"] || {};
    const slider = key => (entry[key] && entry[key].visible);
    return {
      preprocessor: this._el(`paramCN${n}Module`)?.value || "None",
      model_id: entry.needs_model === false ? "" : (this._el(`paramCN${n}Model`)?.value || ""),
      weight: this._number(`paramCN${n}Weight`, 1.0),
      guidance_start: this._number(`paramCN${n}Start`, 0.0),
      guidance_end: this._number(`paramCN${n}End`, 1.0),
      control_mode: this._el(`paramCN${n}Mode`)?.value || "Balanced",
      resize_mode: this._el(`paramCN${n}Resize`)?.value || "Crop and Resize",
      processor_res: this._el(`paramCN${n}Res`)?.dataset.ownerSet
        ? Math.round(this._number(`paramCN${n}Res`, -1)) : -1,
      threshold_a: slider("slider_1") ? this._number(`paramCN${n}ThrA`, -1) : -1,
      threshold_b: slider("slider_2") ? this._number(`paramCN${n}ThrB`, -1) : -1,
      pixel_perfect: this._checked(`checkCN${n}PP`),
      hires_option: this._el(`paramCN${n}Hires`)?.value || "Both",
      control_type: this._stageControlType(n),
    };
  },

  // Sent only on a model that takes ControlNet, with the panel and the unit
  // switched on. Absent otherwise, so every other job is unchanged.
  requestField() {
    if (this.mode !== "control" || !this._checked("checkCN")) return {};
    const units = [];
    this.UNITS.forEach(n => {
      if (!this._checked(`checkCN${n}`)) return;
      const unit = this._settings(n);
      if (unit.processor_res < 64) unit.processor_res = -1;
      const image = this._ownImage(n);
      // A Stage unit without its map would quietly read the canvas instead,
      // which is never what the owner chose. It is left out, and said.
      if (!image && this._el(`paramCN${n}Source`)?.value === "Stage") {
        window.StudioStage?.ensureReady?.().catch(() => {});
        this._watchStage();
        showToast(_i18n("ui.controlnet.stageNotReady",
          "ControlNet unit {n} uses Stage, which is still loading its figure, so it was left out of this picture.", { n }), "info");
        return;
      }
      if (image) unit.image = { data_url: image, origin: "canvas" };
      units.push(unit);
    });
    return units.length ? { controlnet: units } : {};
  },

  // The map this unit's preprocessor makes from its picture -- the canvas
  // composite when it reads the canvas. Forge's own preview.
  async preview(n) {
    const button = this._el(`cnPreviewBtn${n}`);
    const shown = this._el(`cnPreviewImg${n}`);
    const image = this._ownImage(n) || window.StudioCore?.exportCanvas?.();
    if (!image) return null;
    const label = button?.textContent;
    if (button) { button.disabled = true; button.textContent = _i18n("ui.controlnet.previewing", "Preparing…"); }
    try {
      const settings = this._settings(n);
      const r = await fetch(API.base + "/api/controlnet/preprocess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preprocessor: settings.preprocessor, image,
          processor_res: settings.processor_res, threshold_a: settings.threshold_a,
          threshold_b: settings.threshold_b, pixel_perfect: settings.pixel_perfect,
          resize_mode: settings.resize_mode,
          width: parseInt(this._el("paramWidth")?.value, 10) || 1024,
          height: parseInt(this._el("paramHeight")?.value, 10) || 1024,
        }),
      });
      let data = {};
      try { data = await r.json(); } catch (_) { /* reported below */ }
      if (!data.ok) {
        showToast(data.error || _i18n("ui.controlnet.previewFailed", "The preview could not be made."), "error");
        return null;
      }
      if (shown) { shown.src = data.image; shown.hidden = false; }
      return data;
    } catch (_) {
      showToast(_i18n("ui.controlnet.previewFailed", "The preview could not be made."), "error");
      return null;
    } finally {
      if (button) { button.disabled = false; button.textContent = label; }
    }
  },

  // Klein: the map becomes the next Reference Image, and the owner is told
  // its number so the prompt can name it.
  async toKlein(n) {
    const data = await this.preview(n);
    if (!data) return;
    if (!data.is_map) {
      showToast(_i18n("ui.controlnet.noMap", "This preprocessor does not make a picture to use as a reference."), "info");
      return;
    }
    if (KleinReferences.items.length >= KleinReferences.MAX) {
      showToast(_i18n("ui.references.full", "Klein takes up to {max} reference images.",
        { max: KleinReferences.MAX }), "info");
      return;
    }
    try {
      const image = await new Promise((resolve, reject) => {
        const loaded = new Image();
        loaded.onload = () => resolve(loaded);
        loaded.onerror = () => reject(new Error("decode"));
        loaded.src = data.image;
      });
      KleinReferences._add(image, "canvas");
    } catch (_) {
      showToast(_i18n("ui.controlnet.previewFailed", "The preview could not be made."), "error");
      return;
    }
    // In an image edit the canvas is image 1, so the references follow it.
    const number = KleinReferences.items.length + (window.StudioCore?.isCanvasBlank?.() ? 0 : 1);
    showToast(_i18n("ui.controlnet.addedToKlein",
      "Added as reference image {n}. Say in the prompt how to use it, e.g. \"match the pose from image {n}\".",
      { n: number }), "info");
  },

  // Badge text for the collapsed header.
  badge() {
    if (!this._checked("checkCN")) return "off";
    const count = this.UNITS.filter(n => this._checked(`checkCN${n}`)).length;
    if (!count) return "off";
    return count === 1 ? _i18n("ui.controlnet.badge.one", "1 unit")
      : _i18n("ui.controlnet.badge.many", "{n} units", { n: count });
  },
};
window.ControlNetPanel = ControlNetPanel;

// The token bar depends on the model's architecture and the weights mode as
// well as the prompt (EM1's BREAK note), so those changes re-run it too.
// Hoisted, and safe before `TokenCounter` exists further down this file.
function _refreshTokenCountSoon() {
  try { TokenCounter.scheduleTokenCount(); } catch (_) { /* not yet defined */ }
}


// ═══════════════════════════════════════════
// WEBSOCKET PROGRESS
// ═══════════════════════════════════════════

// OOM1. A small choice dialog for the pages outside the Gallery. The
// Gallery's `showConfirmMulti` is private to gallery.js (its script is
// wrapped), so a `window.showConfirmMulti` check silently fell back to the
// browser's bare confirm(). This reuses its styles (gallery.css loads on
// every page): resolves the clicked key, or null on Escape/backdrop. The
// crash notice is its one user.
// A message written "Title?<br><br>detail" reads as a title line over body
// text; anything else is body text alone.
function _dialogMessageHtml(html) {
  const parts = String(html).split(/<br\s*\/?>\s*<br\s*\/?>/);
  if (parts.length < 2) return '<div class="gal-confirm-text">' + html + "</div>";
  return '<div class="gal-confirm-title">' + parts[0] + '</div><div class="gal-confirm-text">' + parts.slice(1).join("<br><br>") + "</div>";
}

function _studioChoose(html, buttons) {
  return new Promise((resolve) => {
    const background = document.createElement("div");
    background.className = "gal-confirm-bg";
    const box = document.createElement("div");
    box.className = "gal-confirm-box";
    const message = document.createElement("div");
    message.className = "gal-confirm-msg";
    message.innerHTML = _dialogMessageHtml(html);
    const actions = document.createElement("div");
    actions.className = "gal-confirm-actions";
    const finish = (key) => {
      document.removeEventListener("keydown", onKey, true);
      background.remove();
      resolve(key);
    };
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); finish(null); }
      if (event.key === "Enter") {
        const primary = buttons.find((b) => (b.cls || "").includes("primary"));
        if (primary) { event.preventDefault(); finish(primary.key); }
      }
    };
    for (const button of buttons) {
      const element = document.createElement("button");
      element.className = "gal-confirm-btn" + (button.cls ? " " + button.cls : "");
      element.textContent = button.label;
      element.addEventListener("click", () => finish(button.key));
      actions.appendChild(element);
    }
    box.append(message, actions);
    background.appendChild(box);
    background.addEventListener("click", (event) => { if (event.target === background) finish(null); });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(background);
  });
}

// Studio's own confirm, for every yes/no question the app asks (DL1): the
// browser's confirm() looks like another program and cannot be themed.
// `message` is plain text; "Title? detail" shows the question as a title
// line. Resolves true for the action, false for Cancel, Escape or a click
// outside. A destructive action is red and Enter does not pick it.
function studioConfirm(message, opts) {
  opts = opts || {};
  const text = String(message);
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const at = text.search(/\?\s+\S/);
  const html = at > 0
    ? esc(text.slice(0, at + 1)) + "<br><br>" + esc(text.slice(at + 1).trim()).replace(/\n/g, "<br>")
    : esc(text).replace(/\n/g, "<br>");
  return _studioChoose(html, [
    { label: opts.cancel || _i18n("dialog.cancel", "Cancel"), key: "cancel" },
    { label: opts.confirm || _i18n("dialog.ok", "OK"), key: "ok", cls: opts.danger ? "danger" : "primary" },
  ]).then((key) => key === "ok");
}
window.studioConfirm = studioConfirm;

// CP1. Studio's own colour picker. A plain <input type="color"> opens the
// operating system's colour dialog, which looks like another program; every
// colour input on the page opens this one instead (the theme editor's, for
// one). It writes the value back into the input and fires the same "input"
// and "change" events, so the code that owns the input does not change.
// Code without an input in the page (the mask swatch) calls
// StudioColorPicker.open(anchor, hex, { onInput, onChange }) directly.
const StudioColorPicker = (() => {
  let pop = null, els = {}, hsv = { h: 0, s: 0, v: 0 }, target = null, original = "", current = "";
  const RECENT_KEY = "studio-recent-colors";

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const toHex = (r, g, b) => "#" + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return { r: n >> 16, g: (n >> 8) & 255, b: n & 255 };
  }
  function rgbToHsv({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
  }
  function hsvToHex({ h, s, v }) {
    const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return toHex(f(5) * 255, f(3) * 255, f(1) * 255);
  }
  function recent() {
    try { const v = JSON.parse(localStorage.getItem(RECENT_KEY)); return Array.isArray(v) ? v.slice(0, 12) : []; } catch (_) { return []; }
  }
  function remember(hex) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify([hex, ...recent().filter((c) => c !== hex)].slice(0, 12))); } catch (_) {}
  }

  function build() {
    pop = document.createElement("div");
    pop.className = "cpop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", _i18n("colorPicker.label", "Colour"));
    pop.hidden = true;
    pop.innerHTML = '<div class="cpop-sv"><span class="cpop-sv-thumb"></span></div>'
      + '<div class="cpop-hue"><span class="cpop-hue-thumb"></span></div>'
      + '<div class="cpop-row"><span class="cpop-preview"></span><input class="cpop-hex" type="text" maxlength="7" spellcheck="false"></div>'
      + '<div class="cpop-recent"></div>';
    els = {
      sv: pop.querySelector(".cpop-sv"), svThumb: pop.querySelector(".cpop-sv-thumb"),
      hue: pop.querySelector(".cpop-hue"), hueThumb: pop.querySelector(".cpop-hue-thumb"),
      preview: pop.querySelector(".cpop-preview"), hex: pop.querySelector(".cpop-hex"), recent: pop.querySelector(".cpop-recent"),
    };
    els.hex.setAttribute("aria-label", _i18n("colorPicker.hex", "Hex colour"));
    const drag = (el, fn) => {
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        fn(e);
        const move = (ev) => fn(ev);
        const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
      });
    };
    drag(els.sv, (e) => {
      const r = els.sv.getBoundingClientRect();
      hsv.s = clamp((e.clientX - r.left) / r.width, 0, 1);
      hsv.v = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
      set(hsvToHex(hsv), true);
    });
    drag(els.hue, (e) => {
      const r = els.hue.getBoundingClientRect();
      hsv.h = clamp((e.clientX - r.left) / r.width, 0, 0.9999) * 360;
      set(hsvToHex(hsv), true);
    });
    els.hex.addEventListener("input", () => {
      let v = els.hex.value.trim();
      if (!v.startsWith("#")) v = "#" + v;
      if (hexToRgb(v)) set(v.toLowerCase(), false, true);
    });
    els.recent.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-color]");
      if (chip) set(chip.dataset.color, false);
    });
    pop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); set(original, false); close(); }
      if (e.key === "Enter") { e.preventDefault(); close(); }
    });
    // A press anywhere else closes the picker and keeps the colour.
    document.addEventListener("pointerdown", (e) => {
      if (pop.hidden || pop.contains(e.target) || (target && target.anchor && target.anchor.contains(e.target))) return;
      close();
    }, true);
    document.body.appendChild(pop);
  }

  function paint() {
    els.sv.style.setProperty("--cpop-hue", "hsl(" + hsv.h + ", 100%, 50%)");
    els.svThumb.style.left = hsv.s * 100 + "%";
    els.svThumb.style.top = (1 - hsv.v) * 100 + "%";
    els.hueThumb.style.left = (hsv.h / 360) * 100 + "%";
    els.preview.style.background = current;
  }

  // fromHsv: the square or the strip moved, so keep their hue even where
  // the colour itself has none (grey, black). typed: the hex field is the
  // source, so it is left as the person is typing it.
  function set(hex, fromHsv, typed) {
    current = hex;
    if (!fromHsv) { const rgb = hexToRgb(hex); if (rgb) { const n = rgbToHsv(rgb); hsv = { h: n.s ? n.h : hsv.h, s: n.s, v: n.v }; } }
    if (!typed) els.hex.value = hex;
    paint();
    if (target && target.onInput) target.onInput(hex);
  }

  function open(anchor, hex, callbacks) {
    if (!pop) build();
    if (!pop.hidden) close();
    target = Object.assign({ anchor }, callbacks || {});
    original = hexToRgb(hex) ? hex.toLowerCase() : "#000000";
    current = original;
    const rgb = hexToRgb(original); hsv = rgbToHsv(rgb);
    els.hex.value = original;
    els.recent.replaceChildren(...recent().map((c) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "cpop-chip"; b.dataset.color = c; b.title = c; b.style.background = c;
      return b;
    }));
    els.recent.hidden = !els.recent.childElementCount;
    paint();
    pop.hidden = false;
    const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    let left = r.left, top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    pop.style.left = clamp(left, 8, window.innerWidth - w - 8) + "px";
    pop.style.top = top + "px";
    els.hex.focus();
    els.hex.select();
  }

  function close() {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    const t = target; target = null;
    if (current !== original) {
      remember(current);
      if (t && t.onChange) t.onChange(current);
    }
    if (t && t.anchor && t.anchor.focus) t.anchor.focus();
  }

  // Colour inputs in the page open the picker instead of the system dialog.
  function forInput(input) {
    open(input, input.value, {
      onInput(hex) { input.value = hex; input.dispatchEvent(new Event("input", { bubbles: true })); },
      onChange() { input.dispatchEvent(new Event("change", { bubbles: true })); },
    });
  }
  document.addEventListener("click", (e) => {
    const input = e.target.closest && e.target.closest('input[type="color"]');
    if (!input || input.disabled) return;
    e.preventDefault();
    forInput(input);
  }, true);
  document.addEventListener("keydown", (e) => {
    const input = e.target.closest && e.target.closest('input[type="color"]');
    if (!input || input.disabled || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    forInput(input);
  }, true);

  return { open, close };
})();
window.StudioColorPicker = StudioColorPicker;

// OOM1. If the launcher restarted Studio's server after an unexpected stop,
// say so -- once -- when the page reaches it again. Asked on every WebSocket
// connect, so a restart (which the socket survives by reconnecting) is seen
// without a reload. The page itself never went away: the canvas is intact.
async function _checkCrashNotice() {
  let notice = null;
  try {
    const response = await fetch(`${window.location.origin}/api/crash_notice`);
    if (!response.ok) return;
    notice = (await response.json()).notice;
  } catch (_) { return; }
  if (!notice) return;
  try {
    await fetch(`${window.location.origin}/api/crash_notice/dismiss`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
  } catch (_) { /* shown anyway; a second showing beats none */ }
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const parts = [_i18n("ui.crash.restarted", "Studio stopped unexpectedly and restarted itself.")];
  if (notice.low_memory) {
    parts.push(_i18n("ui.crash.lowMemory",
      "The computer had run out of memory (RAM was {percent}% full).",
      { percent: esc(Math.round(notice.ram_percent || 0)) }));
  } else {
    parts.push(_i18n("ui.crash.code", "Error code {code}.", { code: esc(notice.exit_code) }));
  }
  const job = notice.job;
  if (job) {
    let line = _i18n("ui.crash.job", "It was making a {size} picture, {steps} steps.",
      { size: esc(job.size || "?"), steps: esc(job.steps || "?") });
    const extras = [];
    if (job.hires) extras.push(_i18n("ui.crash.jobHires", "Hires {scale}x", { scale: esc(job.hires) }));
    if (job.auto_detail) extras.push(_i18n("ui.memory.extra.auto_detail", "Auto Detail"));
    if (extras.length) line += " " + _i18n("ui.memory.extras", "Also on for this job: {extras}.", { extras: extras.join(", ") });
    parts.push(line);
  }
  if (notice.low_memory) {
    parts.push(_i18n("ui.memory.advice",
      "To make room: close other programs, turn off Hires or Auto Detail, or pick a smaller model."));
  }
  parts.push(job
    ? _i18n("ui.crash.kept", "Your canvas and settings are untouched; the job that was running is lost.")
    : _i18n("ui.crash.keptIdle", "Your canvas and settings are untouched."));
  const html = parts.join("<br><br>");
  _studioChoose(html, [{ label: _i18n("ui.crash.ok", "OK"), key: "ok", cls: "primary" }]);
}

const Progress = {
  ws: null,
  listeners: [],

  connect() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    this.ws = new WebSocket(`${proto}//${location.host}/studio/ws`);

    this.ws.onopen = () => {
      console.log("[Studio] WebSocket connected");
      StatusBar.setStatus("ready");
      _checkCrashNotice();
      // Declare this client's preview demand up front so the backend can
      // skip decoding previews nobody is watching.
      this.sendPreviewConfig();
      // A reconnect may be a restarted Studio whose Live is off while this
      // page's is on (code review, 2026-10-21).
      if (window.Live && Live.active) Live._reannounce();
    };

    this.ws.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type === "progress") {
          this._lastWsMsg = Date.now();
          this.listeners.forEach(fn => fn(data));
        } else if (data.type === "model_unloaded") {
          StatusBar.setModelUnloaded();
          showToast(`Model auto-unloaded after ${data.minutes}min idle`, "info");
          _refreshVRAM();
        } else if (String(data.type || "").startsWith("live_") && window.Live
                   && data.client && data.client !== Live._clientId) {
          // Another tab's Live: its frames, its errors, its start and stop.
        } else if (data.type === "live_result") {
          console.log("[Live] Result received, image length:", data.image?.length);
          if (window.Live) Live._onResult(data);
        } else if (data.type === "live_started") {
          console.log("[Live] WS: started");
          if (window.Live) Live._onStarted();
        } else if (data.type === "live_stopped") {
          console.log("[Live] WS: stopped");
          if (window.Live) Live._onStopped();
        } else if (data.type === "live_busy") {
          console.log("[Live] WS: busy, pending:", data.pending);
          if (window.Live) Live._onBusy(data.pending);
        } else if (data.type === "live_error") {
          console.error("[Live] WS: error:", data.message);
          // The server's Live is off under this page: start it again rather
          // than count it as a failed frame.
          if (window.Live && data.inactive) Live._reannounce();
          else if (window.Live) Live._onError(data.message);
        }
      } catch (err) {
        if (e.data && !e.data.startsWith?.("{")) return; // binary frame, ignore
        console.error("[Studio] WebSocket message error:", err, e.data?.slice?.(0, 200));
      }
    };

    this.ws.onclose = () => {
      console.log("[Studio] WebSocket closed, reconnecting in 3s...");
      StatusBar.setStatus("error");
      setTimeout(() => this.connect(), 3000);
    };

    this.ws.onerror = () => {
      this.ws.close();
    };
  },

  onProgress(fn) { this.listeners.push(fn); },

  // HTTP fallback — poll /sdapi/v1/progress when WS is not delivering
  _pollTimer: null,
  _lastWsMsg: 0,

  startPolling() {
    this._pollTimer = setInterval(async () => {
      // Only poll if WS hasn't delivered in 2s and we're generating
      if (Date.now() - this._lastWsMsg < 2000) return;
      if (!window.State?.generating) return;
      try {
        const r = await fetch(`${window.location.origin}/sdapi/v1/progress?skip_current_image=true`);
        const data = await r.json();
        if (data.state) {
          this.listeners.forEach(fn => fn({
            type: "progress",
            progress: data.progress || 0,
            step: data.state.sampling_step || 0,
            total_steps: data.state.sampling_steps || 0,
            job: data.state.job_no || 0,
            job_count: data.state.job_count || 0,
            preview: data.current_image ? ("data:image/png;base64," + data.current_image) : null,
            textinfo: data.textinfo || "",
          }));
        }
      } catch (_) {}
    }, 1500);
  },

  stopPolling() {
    if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null; }
  },

  ping() {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send("ping");
    }
  },

  // Tell the backend whether this client currently wants live previews
  // (Live Preview toggle) and whether its tab is visible. The backend gates
  // the expensive preview decode on this: if no connected client wants a
  // preview, it stops decoding entirely. Safe to call anytime; it no-ops
  // when the socket isn't open (config is re-sent on the next onopen).
  sendPreviewConfig() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const visible = (typeof document !== "undefined" && document.visibilityState)
      ? document.visibilityState === "visible"
      : true;
    const qmode = (window.State && window.State.livePreviewQuality) || "auto";
    try {
      this.ws.send(JSON.stringify({
        type: "preview_config",
        enabled: !!(window.State && window.State.livePreview),
        visible,
        max_edge: 480,
        quality_mode: qmode,   // auto (default) | fast (experimental) | legacy
      }));
    } catch (_) {}
  },
};


// ═══════════════════════════════════════════
// APP STATE
// ═══════════════════════════════════════════

// Per-tab session id (WP-L2). Sent with every generation request so the
// backend can register results (and scratch previews when auto-save is
// off) under this tab's session. The session dies with the tab; the
// backend's startup sweep reaps anything a closed tab left behind.
// crypto.randomUUID is undefined outside secure contexts (Forge over a
// plain-HTTP LAN IP is common) — the fallback matches the backend's
// session-id charset gate ([a-zA-Z0-9-]).
const SESSION_ID = (typeof crypto !== "undefined" && crypto.randomUUID)
  ? crypto.randomUUID()
  : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;

// ═══════════════════════════════════════════
// OUTPUT QUALITY (independent JPEG / WebP state)
// ═══════════════════════════════════════════
// JPEG and WebP quality are separate preferences. They must never
// cross-overwrite through format switches, workflow/tab restore, defaults,
// or session restore. Every save/encode path selects quality by the ACTUAL
// requested format via getOutputQualityForFormat(), so there is one source
// of truth and no scattered magic fallbacks.
const OUTPUT_QUALITY_DEFAULTS = Object.freeze({ jpeg: 80, webp: 75 });

function _normalizeOutputQuality(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(100, Math.max(1, parsed));
}

// Quality for a given output format, or null for PNG / non-lossy formats
// (the backend ignores quality for PNG).
function getOutputQualityForFormat(format) {
  const fmt = String(format || "").toLowerCase();
  if (fmt === "jpeg" || fmt === "jpg") {
    return _normalizeOutputQuality(State.jpegQuality, OUTPUT_QUALITY_DEFAULTS.jpeg);
  }
  if (fmt === "webp") {
    return _normalizeOutputQuality(State.webpQuality, OUTPUT_QUALITY_DEFAULTS.webp);
  }
  return null;
}

// Authoritative read of the output-format controls into State — never
// depends on which slider event fired last.
function syncOutputSettingsFromDOM() {
  const fmt = document.getElementById("settingSaveFormat")?.value || "png";
  State.saveFormat = ["png", "jpeg", "webp"].includes(fmt) ? fmt : "png";
  State.jpegQuality = _normalizeOutputQuality(
    document.getElementById("settingJpegQuality")?.value, OUTPUT_QUALITY_DEFAULTS.jpeg);
  State.webpQuality = _normalizeOutputQuality(
    document.getElementById("settingWebpQuality")?.value, OUTPUT_QUALITY_DEFAULTS.webp);
  State.saveLossless = document.getElementById("toggleWebpLossless")?.classList.contains("on") || false;

  const jpegVal = document.getElementById("settingJpegQualityVal");
  if (jpegVal) jpegVal.textContent = `${State.jpegQuality}%`;
  const webpVal = document.getElementById("settingWebpQualityVal");
  if (webpVal) webpVal.textContent = `${State.webpQuality}%`;
  const fmtJpeg = document.getElementById("fmtJpegOpts");
  if (fmtJpeg) fmtJpeg.style.display = State.saveFormat === "jpeg" ? "" : "none";
  const fmtWebp = document.getElementById("fmtWebpOpts");
  if (fmtWebp) fmtWebp.style.display = State.saveFormat === "webp" ? "" : "none";
  const webpQualityRow = document.getElementById("webpQualityRow");
  if (webpQualityRow) webpQualityRow.style.display = State.saveLossless ? "none" : "";
}

const State = {
  // Generation
  generating: false,
  _pendingModelSwitch: null, // checkpoint title queued while generating
  _pendingVAESwitch: null,   // VAE name queued while generating
  lastResult: null,        // last GenerateResponse
  lastSeed: -1,            // last resolved seed (for recycle button)
  // Session history (WP-L2): one SessionEntry per result, newest first.
  // Replaces the seven parallel output arrays — see _newSessionEntry for
  // the field contract. Capped at the user-configurable session limit.
  sessionEntries: [],
  selectedOutputIdx: 0,
  embedMetadata: true,     // whether to embed generation params in saved images
  saveOutputs: true,       // auto-save generated images to disk
  saveFormat: "png",       // output format: png | jpeg | webp
  jpegQuality: OUTPUT_QUALITY_DEFAULTS.jpeg, // JPEG quality (1-100), independent of WebP
  webpQuality: OUTPUT_QUALITY_DEFAULTS.webp, // WebP quality (1-100), independent of JPEG
  saveLossless: false,     // WebP lossless mode
  galleryFolder: "",       // optional absolute server-side folder for "Save to Gallery" (empty = output/studio/)
  saveDir: "",             // optional absolute server-side folder for auto-save on generate (empty = Forge output dir)
  namePattern: "",         // NM1: file name pattern for saved results (empty = Studio-[number]-[seed])
  livePreview: true,       // show preview thumbnail during generation
  livePreviewQuality: "auto", // preview decode mode: auto (full-res, safe) | fast (experimental) | legacy
  promptCleanup: true,     // tidy the payload copy of prompts on generate
  // Auto Watermark (composited onto the final generated image)
  watermarkEnable: false,
  watermarkName: "",
  watermarkApplyMode: "export", // "export" (stamp on Save/Export) | "generation" (legacy: stamp generated files)
  watermarkPosition: "bottom-right",
  watermarkOpacity: 1.0,   // 0..1
  watermarkScale: 0.15,    // fraction of the shorter edge
  watermarkMargin: 16,     // px
  watermarkRotation: 0,    // degrees
  baseGenW: 768,           // pre-hires base dimensions (restored after display)
  baseGenH: 768,
  _deferPreviewHide: false, // hide preview on tab-return if gen finished while hidden

  // Canvas
  mode: "Create",          // Create | Edit | img2img
  width: 768,
  height: 768,

  // Will be populated from API
  models: [],
  samplers: [],
  schedulers: [],
  upscalers: [],

  // Architecture string of the currently loaded checkpoint (from
  // /studio/check_model_te). Used to gate TE preservation across
  // model swaps — same arch keeps the TE, different arch resets.
  _currentModelArch: "unknown",

  // Action history
  history: [],
  historyIdx: -1,
};

// Deprecated compatibility alias. First-party code must NOT use
// State.saveQuality — it reads/writes the format-appropriate independent
// field instead. Kept non-enumerable for one release so third-party
// extensions that still touch State.saveQuality keep working.
// TODO: remove in a later release once extensions migrate.
Object.defineProperty(State, "saveQuality", {
  configurable: true,
  enumerable: false,
  get() {
    return getOutputQualityForFormat(State.saveFormat) ?? OUTPUT_QUALITY_DEFAULTS.jpeg;
  },
  set(value) {
    if (State.saveFormat === "webp") {
      State.webpQuality = _normalizeOutputQuality(value, OUTPUT_QUALITY_DEFAULTS.webp);
    } else {
      // JPEG is the safest target for PNG/unknown — old code treated
      // saveQuality as JPEG/WebP quality.
      State.jpegQuality = _normalizeOutputQuality(value, OUTPUT_QUALITY_DEFAULTS.jpeg);
    }
  },
});

// Stable runtime helper for other frontend files (canvas-ui, workflow-state).
window.StudioOutputSettings = {
  defaults: OUTPUT_QUALITY_DEFAULTS,
  normalizeQuality: _normalizeOutputQuality,
  qualityForFormat: getOutputQualityForFormat,
  syncFromDOM: syncOutputSettingsFromDOM,
};


// ═══════════════════════════════════════════
// SESSION ENTRIES (WP-L2)
// ═══════════════════════════════════════════
//
// SessionEntry contract:
//   sessionId     — this tab's SESSION_ID
//   entryId       — server-minted id (saved/scratch) or client "live-…" id
//   source        — "saved" | "scratch" | "live"
//   canDeleteFile — true ONLY for source:"scratch" (backend gates deletion
//                   on its own registry too; never inferred from a URL)
//   url           — displayable URL: same-origin file URL for saved/scratch,
//                   data: URL for "live"
//   thumbUrl      — /studio/session_thumb?id=… for saved/scratch; === url for "live"
//   b64           — base64 data URL, kept on the NEWEST entry of the latest
//                   batch only (canvas fast path); null on all older entries.
//                   "live" entries are exempt (their url IS the data URL).
//   infotext, filename, contentHash, floatPath, maskPath, floatStats —
//                   same semantics as the old parallel arrays
//   width/height  — from the generation response when known, else 0 (the
//                   strip fills them from naturalWidth on first load)
//   ts            — Date.now() at insertion

let _liveEntrySeq = 0;

// User-configurable session history cap (Settings → "Session history size").
function _sessionLimit() {
  const raw = parseInt(window.Prefs?.get("session_limit", 50), 10);
  const v = isNaN(raw) ? 50 : raw;
  return Math.max(8, Math.min(200, v));
}

// Enforce the cap on State.sessionEntries (newest first) and report the
// entries that fell off to the backend so scratch files get deleted and
// registry rows dropped. Saved files are NEVER deleted by eviction — the
// backend only unlinks source:"scratch" rows it owns.
function _applySessionLimit() {
  const limit = _sessionLimit();
  if (State.sessionEntries.length <= limit) return;
  const evicted = State.sessionEntries.slice(limit);
  State.sessionEntries = State.sessionEntries.slice(0, limit);
  if (State.selectedOutputIdx >= State.sessionEntries.length) State.selectedOutputIdx = 0;
  _reportEvictedEntries(evicted);
}

function _reportEvictedEntries(entries) {
  const ids = entries
    .filter(e => e && e.entryId && e.source !== "live" && e.source !== "studio-result")
    .map(e => e.entryId);
  if (!ids.length) return;
  fetch(API.base + "/studio/session_evict", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: SESSION_ID, entry_ids: ids }),
  }).catch(() => { /* best-effort; the startup sweep is the backstop */ });
}

// Empty the session (strip + grid) and tell the backend to drop this
// session's registry rows + scratch files. Other tabs' sessions untouched.
function _clearSession() {
  State.sessionEntries = [];
  State.selectedOutputIdx = 0;
  renderOutputGallery();
  if (State._resultPreviewActive) _hidePreview();
  fetch(API.base + "/studio/session_clear", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: SESSION_ID }),
  }).catch(() => { /* best-effort; the startup sweep is the backstop */ });
}

// Entry for a Live Painting result: the data URL is the image — no file,
// no backend round-trip, exempt from scratch lifecycle and b64 retention.
function _newLiveEntry(dataUrl) {
  return {
    sessionId: SESSION_ID,
    entryId: `live-${Date.now()}-${_liveEntrySeq++}`,
    source: "live",
    canDeleteFile: false,
    url: dataUrl,
    thumbUrl: dataUrl,
    b64: dataUrl,
    infotext: "", filename: "", contentHash: "",
    floatPath: "", maskPath: "", floatStats: null,
    width: 0, height: 0,
    ts: Date.now(),
  };
}

// Displayable source for entry `idx`. Prefer the file URL when one exists:
// on Firefox + calibrated wide-gamut, decoding from a data URL produces
// drifted pixel values vs decoding the same bytes fetched from disk —
// the file URL is the byte-faithful source. Fall back to the cached b64
// only when there's no URL ("live" entries' url IS their data URL).
function _pickOutputSource(idx) {
  const e = State.sessionEntries && State.sessionEntries[idx];
  if (!e) return null;
  return e.url || e.b64 || null;
}

// Backend save endpoints (/studio/save_image, /studio/export_exr) want a
// base64 data URL. When _pickOutputSource returns a /file= URL, fetch
// it fresh from disk and convert — this is the byte-faithful source,
// avoiding the cached b64 that drifts on the affected setups.
// Same-origin URL for a Studio-written file (image or .float32.bin/mask
// sidecar). Unlike Forge's /file= route this also serves user-chosen save
// folders outside the Forge output tree (path-validated server-side).
function _studioFileUrl(path) {
  return API.base + "/studio/file?path=" + encodeURIComponent(path);
}

// Explicitly trust a typed server-visible folder so Studio may save there.
// This is the user action that makes a typed (remote/VM) path usable — paths
// are never trusted just by appearing in a save/generation request. Returns
// true on success.
async function _trustSaveFolder(path) {
  const p = (path || "").trim();
  if (!p) { showToast("Type a folder path first", "info"); return false; }
  try {
    const r = await fetch(API.base + "/studio/trust-save-root", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: p }),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.ok) { showToast("Folder trusted — Studio can save here", "success"); return true; }
    showToast(data.error || "Could not trust folder", "error");
    return false;
  } catch (e) {
    showToast("Could not reach server: " + e.message, "error");
    return false;
  }
}

// FP1. Every Browse button in Studio opens the operating system's own folder
// dialog -- File Explorer's "Select Folder" on Windows -- through ONE server
// route (`folder_dialog.py`). Studio binds 127.0.0.1, so the server's desktop
// is the owner's desktop; the browser itself can never hand the page a folder
// PATH, which is what every one of these settings stores. Owner, 2026-10-18:
// typing or pasting a models path was "horribly inconvenient".
//
// Resolves with the chosen folder; "" when the owner cancelled or a dialog is
// already open (both quiet for the caller); null when no dialog could be
// shown at all and the in-page browser is not there either -- the caller's
// typed field is the way forward then. Where the server has no desktop
// (headless, a container) the in-page browser of the SERVER's disk
// (`studio-dir-picker.js`) stands in, as it did for every button before.
//
// `start` is the folder the dialog opens in: whatever the field holds, or the
// folder currently configured. The answer only fills a field. Trust, save and
// validation stay with each setting's own route.
let _folderDialogPending = false;
async function _studioPickFolder(options) {
  const purpose = (options && options.purpose) || "folder";
  const start = String((options && options.start) || "").trim();
  if (_folderDialogPending) {
    showToast(_i18n("folderDialog.busy", "A folder dialog is already open — finish choosing there."), "info");
    return "";
  }
  _folderDialogPending = true;
  let data = null;
  try {
    const r = await fetch(API.base + "/studio/pick_folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ purpose, start }),
    });
    data = await r.json().catch(() => null);
  } catch (_) {
    data = null;
  } finally {
    _folderDialogPending = false;
  }
  if (data && typeof data.path === "string") return data.path.trim();
  if (data && data.busy) {
    showToast(data.error || _i18n("folderDialog.busy", "A folder dialog is already open — finish choosing there."), "info");
    return "";
  }
  const picker = window.StudioDirPicker;
  if (picker && typeof picker.choose === "function") return (await picker.choose()) || "";
  showToast(_i18n("folderDialog.unavailable", "No folder dialog on this machine — type the folder's path instead"), "info");
  return null;
}
// gallery.js's Link folder uses the same dialog.
window.studioPickFolder = _studioPickFolder;

// OF1. Settings > Save folder and Save tree, as output-group fields: only the
// ones that differ from the default (Studio's own folder, Studio's tree), or
// null when both are default and there is no purpose. Read from the DOM at
// submit time, like the format: the field is the thing the owner just touched.
// The server decides whether the folder is trusted and says so if it is not.
function _saveLocationFields(purpose) {
  const dir = (document.getElementById("settingSaveDir")?.value ?? State.saveDir ?? "")
    .trim();
  const tree = (document.getElementById("settingSaveTree")?.value ?? State.saveTree)
    === "neo" ? "neo" : "studio";
  const fields = {};
  if (dir) fields.save_dir = dir;
  if (tree === "neo") fields.save_tree = "neo";
  if (purpose === "upscaled") fields.purpose = "upscaled";
  // NM1. The owner's file name pattern; the server validates it and says why
  // a bad one is refused.
  const pattern = (document.getElementById("settingNamePattern")?.value ?? State.namePattern ?? "")
    .trim();
  if (pattern) fields.name_pattern = pattern;
  return Object.keys(fields).length ? fields : null;
}

// NM1. Settings > Save folder > File name: a preview of the pattern with
// sample values, and the same refusals the server makes
// (forge_headless/name_pattern.py), so a typo shows before Generate.
const NAME_PATTERN_SAMPLE = {
  number: "00012", seed: "1234567890", steps: "28", cfg: "5", shift: "3",
  sampler: "Euler a", scheduler: "Normal", width: "1024", height: "1024",
  model_name: "model", mode: "create", prompt: "a_cat_on_a_windowsill",
  prompt_spaces: "a cat on a windowsill", prompt_words: "a cat on a windowsill",
  prompt_hash: "3f2a9c1b", denoising: "",
};
function _namePatternPreview(pattern) {
  const text = String(pattern || "").trim();
  if (!text) return { ok: true, name: "Studio-00012-1234567890.png" };
  if (text.length > 200) return { ok: false, message: "The pattern is longer than 200 characters." };
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
    + `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  let out = "";
  const unknown = [];
  const re = /(.*?)(?:\[([^\[\]]+)\]|$)/gy;
  let m;
  while ((m = re.exec(text)) && re.lastIndex <= text.length) {
    const literal = m[1] || "";
    if (/[<>:"/\\|?*\x00-\x1f]/.test(literal)) {
      return { ok: false, message: "A file name cannot contain < > : \" / \\ | ? *" };
    }
    if (m[2] === undefined) { out += literal; if (m[0] === "") break; continue; }
    const token = m[2].replace(/<[^>]*>/g, "").toLowerCase();
    let value;
    if (token === "date") value = date;
    else if (token === "datetime") {
      // The common strftime codes; the server formats the real name.
      const fmt = (m[2].match(/<([^>]*)>/) || [])[1];
      const codes = { Y: now.getFullYear(), y: two(now.getFullYear() % 100), m: two(now.getMonth() + 1),
        d: two(now.getDate()), H: two(now.getHours()), M: two(now.getMinutes()), S: two(now.getSeconds()) };
      value = fmt ? fmt.replace(/%([YymdHMS%])/g, (_, c) => (c === "%" ? "%" : codes[c])) : stamp;
    }
    else if (Object.prototype.hasOwnProperty.call(NAME_PATTERN_SAMPLE, token)) value = NAME_PATTERN_SAMPLE[token];
    else { unknown.push(`[${m[2]}]`); continue; }
    if (token === "denoising") continue;   // txt2img writes nothing, as Neo does
    out += literal + value;
  }
  if (unknown.length) return { ok: false, message: `Unknown token ${unknown.join(", ")}.` };
  return { ok: true, name: `${out.trim() || "Studio"}.png` };
}
function _renderNamePatternPreview() {
  const el = document.getElementById("settingNamePatternPreview");
  if (!el) return;
  const result = _namePatternPreview(document.getElementById("settingNamePattern")?.value);
  el.textContent = result.ok ? `Example: ${result.name}` : result.message;
  el.style.color = result.ok ? "" : "var(--error, #e06c75)";
}

// OF1. The format and folder an ESRGAN-only upscale is saved with -- the same
// Settings the generation's output group reads, as the Extension sends its
// save_format / save_quality / save_lossless with the upscale.
function _upscaleOutputGroup() {
  const format = (document.getElementById("settingSaveFormat")?.value || "png")
    .trim().toLowerCase();
  const group = { format, ...(_saveLocationFields("") || {}) };
  if (format === "webp"
      && document.getElementById("toggleWebpLossless")?.classList.contains("on")) {
    group.lossless = true;
  } else {
    const quality = getOutputQualityForFormat(format);
    if (Number.isFinite(quality)) group.quality = Math.max(1, Math.min(100, quality | 0));
  }
  return group;
}

// Render the persisted trusted-save-folder list (with Remove) in Settings.
async function _renderTrustedRoots() {
  const el = document.getElementById("trustedRootsList");
  if (!el) return;
  try {
    const r = await fetch(API.base + "/studio/trusted-save-roots");
    const data = await r.json().catch(() => ({}));
    const roots = (data && data.roots) || [];
    el.innerHTML = "";
    if (!roots.length) return;
    const title = document.createElement("div");
    title.style.cssText = "font-size:10px;color:var(--text-4);";
    title.textContent = "Trusted save folders:";
    el.appendChild(title);
    roots.forEach(p => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:6px;";
      const span = document.createElement("span");
      span.style.cssText = "flex:1 1 auto;min-width:0;font-size:10px;color:var(--text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      span.textContent = p; span.title = p;
      const rm = document.createElement("button");
      rm.className = "defaults-btn"; rm.style.cssText = "font-size:9px;padding:1px 6px;";
      rm.textContent = "Remove";
      rm.addEventListener("click", async () => {
        try {
          await fetch(API.base + "/studio/untrust-save-root", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: p }),
          });
        } catch (_) {}
        _renderTrustedRoots();
      });
      row.appendChild(span); row.appendChild(rm);
      el.appendChild(row);
    });
  } catch (_) { /* best-effort */ }
}

async function _resolveEntryB64(entry) {
  if (!entry) return null;
  // Newest-of-batch fast path; "live" entries always land here too.
  if (entry.b64) return entry.b64;
  const src = entry.url;
  if (!src) return null;
  if (src.startsWith("data:")) return src;
  const resp = await fetch(src);
  const blob = await resp.blob();
  // Deliberately NOT cached back onto the entry — the newest-only
  // retention rule is what bounds session memory.
  return await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function _resolveOutputAsB64(idx) {
  return _resolveEntryB64(State.sessionEntries && State.sessionEntries[idx]);
}


// ═══════════════════════════════════════════
// LIVE PAINTING
// ═══════════════════════════════════════════
// Completion-triggered img2img loop adapted from Krita AI Diffusion.
// Frontend responsibilities: change detection, debounce, seed management,
// preview layer updates. Backend (studio_live.py) handles queue and generation.

// The model a job NAMES: Generate's selection (`doGenerate`), and since LV1
// every Live frame's, so a frame runs on the model on the Generate panel
// rather than whatever happens to be resident.
function _jobModelSelection() {
  const _selectionId = (id) => {
    const value = (document.getElementById(id)?.value || "").trim();
    // "None" and "Automatic" are UI sentinels, not catalogue ids.
    return (!value || value === "None" || value === "Automatic") ? "" : value;
  };
  const _checkpoint = _selectionId("paramModel");
  // The CHECKPOINT is the model; the other two are components it may carry
  // itself. Requiring all three sent `null` for an SDXL checkpoint -- which
  // bundles its own CLIP and VAE and has nothing to put in those fields --
  // and the job then fell through to "No warm model session is ready".
  // Empty strings are how the Extension says "nothing external"
  // (studio_api.py:5747, 5760 collapse "None"/"Bundled"/"Automatic"/"").
  return _checkpoint ? {
    checkpoint_model_id: _checkpoint,
    text_encoder_model_id: _selectionId("paramTextEncoder"),
    vae_model_id: _selectionId("paramVAE"),
  } : null;
}

// MH1. Hires -> Model: the model the Hires pass and Auto Detail run on
// (owner, 2026-10-22). "Same" is the base model. Another model brings its own
// Text Encoder and VAE, chosen the way the main Model box chooses them: this
// checkpoint's own memory, then the main box's when the architecture is the
// same, then the architecture's memory. Never a guess.
const HiresModel = {
  _ids: { model: "paramHrCheckpoint", te: "paramHrTextEncoder", vae: "paramHrVAE" },
  _el(key) { return document.getElementById(this._ids[key]); },
  _arch: "unknown",

  chosen() {
    const value = this._el("model")?.value || "";
    return value && value !== "Same" ? value : "";
  },

  // The main box's option lists, current value kept where it still exists.
  _copyOptions(fromId, select, fallback) {
    const from = document.getElementById(fromId);
    if (!from || !select) return;
    const keep = select.dataset.pendingValue || select.value;
    select.innerHTML = from.innerHTML;
    select.value = _optionExists(select, keep) ? keep : fallback;
    if (select.value === keep) delete select.dataset.pendingValue;
    _syncSelectUI(select);
  },

  // reason: "model-change" picks components; anything else keeps them.
  async refresh(reason = "populate") {
    const row = document.getElementById("hrModelComponents");
    const te = this._el("te");
    const vae = this._el("vae");
    const id = this.chosen();
    if (!row || !te || !vae) return;
    this._copyOptions("paramTextEncoder", te, "None");
    this._copyOptions("paramVAE", vae, "Automatic");
    if (!id) {
      row.style.display = "none";
      return;
    }
    row.style.display = "";
    const check = await checkModelTE(id);
    if (id !== this.chosen()) return;      // changed again while we asked
    this._arch = check.arch || "unknown";
    const teCell = document.getElementById("hrTextEncoderCell");
    if (teCell) teCell.style.display = check.needs_te ? "" : "none";
    if (!check.needs_te) te.value = "None";
    if (reason !== "model-change") {
      _syncSelectUI(te);
      return;
    }
    const mem = _readComponentMemory();
    const entry = mem.by_model?.[id] || {};
    const baseArch = State._currentModelCheck?.arch;
    const sameArch = _isUsableArch(this._arch) && baseArch === this._arch;
    const pick = (select, own, main, byArch, fallback) => {
      const found = [own, sameArch ? main : "", _isUsableArch(this._arch) ? byArch : ""]
        .find(v => v && v !== fallback && _optionExists(select, v));
      select.value = found || fallback;
      _syncSelectUI(select);
    };
    if (check.needs_te) {
      pick(te, entry.te, document.getElementById("paramTextEncoder")?.value,
           mem.by_arch?.[this._arch]?.te, "None");
    }
    if (Object.prototype.hasOwnProperty.call(entry, "vae") && entry.vae === null) {
      vae.value = "Automatic";
      _syncSelectUI(vae);
    } else {
      pick(vae, entry.vae, document.getElementById("paramVAE")?.value,
           mem.by_arch?.[this._arch]?.vae, "Automatic");
    }
    if (check.needs_te && te.value === "None") {
      showToast(_i18n("toast.hires.teNeeded",
        "The Hires model needs a text encoder: choose one under Hires Fix"), "info");
    }
  },

  // The three ids the job sends as `hires.model`, or null for "Same".
  selection() {
    const id = this.chosen();
    if (!id) return null;
    const value = (key, sentinels) => {
      const v = (this._el(key)?.value || "").trim();
      return sentinels.includes(v) ? "" : v;
    };
    return {
      checkpoint_model_id: id,
      text_encoder_model_id: value("te", ["", "None"]),
      vae_model_id: value("vae", ["", "None", "Automatic"]),
    };
  },

  bind() {
    this._el("model")?.addEventListener("change", () => this.refresh("model-change"));
    this._el("te")?.addEventListener("change", () =>
      rememberExternalTE(this.chosen(), this._arch, this._el("te").value));
    this._el("vae")?.addEventListener("change", () => {
      const v = this._el("vae").value;
      rememberVAE(this.chosen(), this._arch,
                  v && v !== "Automatic" && v !== "None" ? v : null);
    });
  },
};

// MH2. The Refiner (owner, 2026-10-22): a second checkpoint of the SAME
// family takes over the sampling at a step, then Hires and Auto Detail run on
// it. Only its checkpoint travels: it keeps the main model's Text Encoder and
// VAE, as Neo's Refiner keeps the prompt's encoding.
const Refiner = {
  _el(id) { return document.getElementById(id); },

  // Its own LoRAs (owner, 2026-10-23): "same" sends nothing (the main
  // prompt's, Neo's fast path), "none" sends "", "own" sends the chips as
  // `<lora:name:weight>` tags -- which replace the main prompt's for the
  // Refiner's steps, Hires and Auto Detail (`refiner_port`).
  _loras: [],
  _selfWrite: false,

  // The `refiner` group a job sends, or null when the section is off.
  group() {
    if (!this._el("checkRefiner")?.classList.contains("checked")) return null;
    const mode = this._mode();
    return {
      enabled: true,
      checkpoint_model_id: (this._el("paramRefinerCheckpoint")?.value || "").trim(),
      switch_at_step: parseInt(this._el("paramRefinerSwitch")?.value, 10) || 0,
      cfg: parseFloat(this._el("paramRefinerCFG")?.value) || 0,
      ...(mode === "none" ? { loras: "" } : mode === "own" ? { loras: this.compileTags() } : {}),
    };
  },

  _mode() {
    const v = this._el("paramRefinerLoraMode")?.value;
    return v === "none" || v === "own" ? v : "same";
  },

  // The chips as tags, the AD slot stack's spelling (`ad-lora-stack.js`).
  compileTags() {
    return this._loras.map(it => `<lora:${it.name}:${Number.isFinite(it.weight) ? it.weight : 1}>`).join(", ");
  },

  _weight(w) {
    let n = parseFloat(w);
    if (!isFinite(n)) n = 1.0;
    return Math.round(Math.min(10, Math.max(-10, n)) * 100) / 100;
  },

  _sanitize(items) {
    if (!Array.isArray(items)) return [];
    return items
      .map(it => ({ name: String(it?.name || "").split("/").pop(), weight: this._weight(it?.weight) }))
      .filter(it => it.name);
  },

  _setMode(mode) {
    const select = this._el("paramRefinerLoraMode");
    if (!select) return;
    select.value = mode;
    _syncSelectUI(select);
    this._showRow();
  },

  _showRow() {
    const row = this._el("refinerLoraRow");
    if (row) row.style.display = this._mode() === "own" ? "" : "none";
  },

  // Mirrored into the hidden input, so workflows, tabs and sessions keep it.
  _commit() {
    const hidden = this._el("refinerLoraStack");
    if (hidden) {
      this._selfWrite = true;
      hidden.value = JSON.stringify(this._loras);
      hidden.dispatchEvent(new Event("input", { bubbles: true }));
      this._selfWrite = false;
    }
    this._render();
  },

  addLora(lora, weight) {
    const name = String((typeof lora === "string" ? lora : lora?.name) || "").split("/").pop();
    if (!name) return;
    if (this._loras.some(it => it.name === name)) {
      showToast(_i18n("toast.refiner.loraTwice", "{name} is already in the Refiner's LoRAs", { name }), "info");
      return;
    }
    const w = typeof weight === "number" ? weight : (lora?.preferred_weight > 0 ? lora.preferred_weight : 1.0);
    this._loras.push({ name, weight: this._weight(w) });
    this._commit();
  },

  _render() {
    const box = this._el("refinerLoraChips");
    if (!box) return;
    box.innerHTML = "";
    this._loras.forEach((it, index) => {
      const chip = document.createElement("span");
      chip.className = "ad-lora-chip";
      const alias = it.name.replace(/\.(safetensors|ckpt|pt|pth|bin)$/i, "");
      chip.innerHTML =
        `<span class="ad-lora-name" title="${_escapeHtml(it.name)}">${_escapeHtml(alias)}</span>` +
        `<input class="ad-lora-weight" type="number" step="0.05" value="${it.weight}" aria-label="${_escapeHtml(_i18n("ui.refiner.loras.weight", "LoRA weight"))}">` +
        `<button type="button" class="ad-lora-remove" aria-label="${_escapeHtml(_i18n("ui.refiner.loras.remove", "Remove LoRA"))}">×</button>`;
      chip.querySelector(".ad-lora-weight").addEventListener("change", (e) => {
        it.weight = this._weight(e.target.value);
        e.target.value = it.weight;
        const hidden = this._el("refinerLoraStack");
        if (hidden) { this._selfWrite = true; hidden.value = JSON.stringify(this._loras);
          hidden.dispatchEvent(new Event("input", { bubbles: true })); this._selfWrite = false; }
      });
      chip.querySelector(".ad-lora-remove").addEventListener("click", () => {
        this._loras.splice(index, 1);
        this._commit();
      });
      box.appendChild(chip);
    });
  },

  // After a workflow, tab or session wrote the hidden input or the mode.
  restoreFromHidden() {
    const hidden = this._el("refinerLoraStack");
    try { this._loras = this._sanitize(JSON.parse(hidden?.value || "[]")); }
    catch (_) { this._loras = []; }
    this._render();
    this._showRow();
  },

  // A checkpoint of another architecture is said at once, here, rather than
  // when the job is refused; the server's header check is the authority.
  async _checkFamily() {
    const id = this._el("paramRefinerCheckpoint")?.value || "";
    const base = State._currentModelCheck?.arch;
    if (!id || !_isUsableArch(base)) return;
    const arch = (await checkModelTE(id)).arch;
    if (_isUsableArch(arch) && arch !== base) {
      showToast(_i18n("toast.refiner.family",
        "The Refiner must be the same kind of model as the main one; for another family, use Hires Fix > Model"),
        "info");
    }
  },

  // Reusing a picture brings its Refiner back, or turns the Refiner off when
  // the picture had none -- Neo's own paste fields (`refiner.py`:
  // `enable_refiner` is "Refiner" in the parameters). The step comes back
  // from Neo's fraction and the picture's Steps.
  fromReusedInfotext(p) {
    const check = this._el("checkRefiner");
    const select = this._el("paramRefinerCheckpoint");
    if (!check || !select) return;
    if (!p || !p.refiner) { check.classList.remove("checked"); return; }
    const option = [...select.options].find(o => o.value && (o.textContent === p.refiner || o.value === p.refiner));
    if (!option) {
      check.classList.remove("checked");
      showToast(_i18n("toast.refiner.missing", "This picture's Refiner, {name}, is not in your checkpoints",
                      { name: p.refiner }), "info");
      return;
    }
    select.value = option.value;
    _syncSelectUI(select);
    check.classList.add("checked");
    const at = parseFloat(p.refinerSwitchAt);
    const steps = parseInt(p.steps, 10);
    if (isFinite(at) && steps > 0) this._el("paramRefinerSwitch").value = String(Math.round(at * steps));
    // Its own LoRAs: "Refiner LoRAs" is absent (the main prompt's), "None",
    // or the tags, quoted as Neo quotes any value with ":" in it.
    let loras = p.refinerLoRAs == null ? null : String(p.refinerLoRAs).trim();
    if (loras && loras.length > 1 && loras[0] === '"' && loras[loras.length - 1] === '"') {
      try { loras = String(JSON.parse(loras)); } catch (_) { loras = loras.slice(1, -1); }
    }
    if (!loras) { this._setMode("same"); return; }
    if (loras === "None") { this._setMode("none"); return; }
    const found = [...loras.matchAll(/<lora:([^:>]+)(?::(-?[\d.]+))?[^>]*>/g)];
    this._loras = this._sanitize(found.map(m => ({ name: m[1], weight: m[2] ?? 1 })));
    this._commit();
    this._setMode("own");
  },

  bind() {
    this._el("paramRefinerCheckpoint")?.addEventListener("change", () => this._checkFamily());
    this._el("paramRefinerLoraMode")?.addEventListener("change", () => this._showRow());
    this._el("refinerLoraAdd")?.addEventListener("click", () => {
      if (window.LoraBrowser && typeof window.LoraBrowser.openPick === "function") {
        window.LoraBrowser.openPick((lora, weight) => this.addLora(lora, weight));
      } else {
        showToast(_i18n("toast.refiner.noLoraBrowser", "The LoRA Browser is not available"), "error");
      }
    });
    // A workflow or tab restore writes the hidden input and says so; our own
    // writes are ignored, so editing a weight keeps its focus.
    this._el("refinerLoraStack")?.addEventListener("input", () => {
      if (!this._selfWrite) this.restoreFromHidden();
    });
    this.restoreFromHidden();
  },
};

const Live = {
  // State
  // This page's id for itself. Live events reach every open tab; each tab
  // shows only its own (`Progress` drops the rest).
  _clientId: Math.random().toString(36).slice(2, 12) + Date.now().toString(36),
  active: false,
  generating: false,
  pending: false,
  seed: -1,
  strength: 0.3,
  lastHash: "",
  _canvasDebounce: null,
  _promptDebounce: null,
  _watchdog: null,
  _watchdogTimeout: 15000, // initial conservative timeout before first gen completes
  _avgGenTime: 0,          // rolling average of generation times
  _lastGenStart: 0,        // timestamp of last submit

  // --- Controls ---

  async toggle() {
    if (this.active) {
      await this.stop();
    } else {
      await this.start();
    }
  },

  async start() {
    try {
      console.log("[Live] Starting...");
      // Customize mode exits cleanly before Live begins — no re-mount can
      // happen mid-session (WP-L3 generation lock).
      if (window.Customizer?.active) Customizer.exit();
      await API.liveStart({ client: this._clientId });
      this._errors = 0;
      // Seed: generate one if not set
      if (this.seed < 0) this.seed = Math.floor(Math.random() * 2147483647);
      this.active = true;
      this.lastHash = "";
      this._disableAD();
      this._updateUI();
      window.Customizer?.updateToggleState();
      console.log("[Live] Active, seed:", this.seed);
      window.Education?.maybeShowTip?.("live");
      // Trigger an initial submit with current canvas state
      this._scheduleCanvasCheck(0);
    } catch (e) {
      console.error("[Live] Start failed:", e);
      showToast(_i18n("toast.live.failed", "Live painting failed to start"), "error");
    }
  },

  async stop() {
    try {
      await API.liveStop({ client: this._clientId });
    } catch (e) {
      console.error("[Live] Stop failed:", e);
    }
    this.active = false;
    this._errors = 0;
    this.generating = false;
    this.pending = false;
    this._clearTimers();
    this._restoreAD();
    this._hidePreviewLayer();
    this._updateUI();
    window.Customizer?.updateToggleState();
  },

  rerollSeed() {
    this.seed = Math.floor(Math.random() * 2147483647);
    this._updateSeedDisplay();
    if (this.active) this._submitNow();
  },

  // --- Canvas change detection ---

  onCanvasChanged() {
    // Called from canvas-core.js on pointerup
    if (!this.active) return;
    this._scheduleCanvasCheck(300); // 300ms debounce
  },

  onPromptChanged() {
    // Called from prompt input events
    if (!this.active) return;
    clearTimeout(this._promptDebounce);
    this._promptDebounce = setTimeout(() => this._submitIfChanged(), 500);
  },

  onSettingsChanged() {
    // Called when strength or other Live settings change
    if (!this.active) return;
    this._submitIfChanged();
  },

  _scheduleCanvasCheck(delay) {
    clearTimeout(this._canvasDebounce);
    this._canvasDebounce = setTimeout(() => this._submitIfChanged(), delay);
  },

  _clearTimers() {
    clearTimeout(this._canvasDebounce);
    clearTimeout(this._promptDebounce);
    clearTimeout(this._watchdog);
    this._canvasDebounce = null;
    this._promptDebounce = null;
    this._watchdog = null;
  },

  _startWatchdog() {
    clearTimeout(this._watchdog);
    this._lastGenStart = Date.now();
    // Adaptive timeout: 2x the average gen time, minimum 10s, max 30s
    const timeout = this._avgGenTime > 0
      ? Math.min(30000, Math.max(10000, this._avgGenTime * 2))
      : this._watchdogTimeout;
    this._watchdog = setTimeout(() => {
      if (!this.active || !this.generating) return;
      console.warn("[Live] Watchdog: no result after", (timeout / 1000).toFixed(1), "s — re-submitting");
      this.generating = false;
      this.lastHash = ""; // Force re-submit
      this._submitIfChanged();
    }, timeout);
  },

  // --- Submission ---

  _submitIfChanged() {
    if (!this.active) return;
    const spec = this._buildSpec();
    if (!spec) { console.warn("[Live] _buildSpec returned null"); return; }
    if (spec.input_hash === this.lastHash) return; // Nothing changed
    this.lastHash = spec.input_hash;
    this.generating = true;
    State._resultPreviewActive = false; // Allow progress previews for this generation
    this._updateUI();
    console.log("[Live] Submitting, hash:", spec.input_hash, "image size:", spec.image?.length);
    this._startWatchdog();
    API.liveSubmit(spec).catch(e => this._submitFailed(e));
  },

  _submitNow() {
    // Force submit regardless of hash (used by reroll)
    if (!this.active) return;
    const spec = this._buildSpec();
    if (!spec) return;
    this.lastHash = spec.input_hash + "_force_" + Date.now(); // Ensure different hash
    this.generating = true;
    this._updateUI();
    this._startWatchdog();
    API.liveSubmit(spec).catch(e => this._submitFailed(e));
  },

  _buildSpec() {
    // Composite visible canvas layers and build the submission spec
    if (!window.StudioCore) return null;

    const w = parseInt(document.getElementById("paramWidth")?.value) || 512;
    const h = parseInt(document.getElementById("paramHeight")?.value) || 512;
    const prompt = document.getElementById("paramPrompt")?.value || "";
    const negPrompt = document.getElementById("paramNeg")?.value || "";

    // Composite canvas to an offscreen canvas at generation resolution
    const imageB64 = StudioCore.compositeForLive(w, h);
    if (!imageB64) return null;

    // Build input hash: FNV-1a of (image + prompt + settings)
    const hashInput = imageB64.slice(-200) + "|" + prompt + "|" + negPrompt
      + "|" + this.seed + "|" + this.strength + "|" + w + "|" + h;
    const inputHash = this._fnv1a(hashInput);

    return {
      image: imageB64,
      prompt,
      negative_prompt: negPrompt,
      seed: this.seed,
      strength: this.strength,
      width: w,
      height: h,
      // Read from existing Canvas generation params
      sampler_name: document.getElementById("paramSampler")?.value || "Euler",
      scheduler: document.getElementById("paramScheduler")?.value || "Automatic",
      cfg_scale: _num("paramCFG", 7.0),
      steps: parseInt(document.getElementById("paramSteps")?.value) || 20,
      input_hash: inputHash,
      // LV1. The model on the Generate panel, as Generate names it.
      model_selection: _jobModelSelection(),
      client: this._clientId,
    };
  },

  // --- FNV-1a hash (fast, non-crypto) ---

  _fnv1a(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = (hash * 0x01000193) >>> 0;
    }
    return hash.toString(36);
  },

  // --- WebSocket event handlers ---

  _onResult(data) {
    this.generating = false;
    this._errors = 0;
    clearTimeout(this._watchdog);

    // Track generation time for adaptive watchdog
    if (this._lastGenStart > 0) {
      const elapsed = Date.now() - this._lastGenStart;
      this._avgGenTime = this._avgGenTime > 0
        ? this._avgGenTime * 0.7 + elapsed * 0.3  // exponential moving average
        : elapsed;
      console.log("[Live] Result received in", (elapsed / 1000).toFixed(1), "s (avg:", (this._avgGenTime / 1000).toFixed(1), "s), image length:", data.image?.length);
    } else {
      console.log("[Live] Result received, image length:", data.image?.length);
    }

    // Store result for Apply
    this._lastResult = data.image;

    // Show in viewport preview — direct DOM, bypass State preview machinery
    const wrap = document.getElementById("canvasPreviewWrap");
    const img = document.getElementById("canvasPreview");
    const closeBtn = document.getElementById("canvasPreviewClose");
    const label = document.getElementById("canvasPreviewLabel");
    if (img && wrap) {
      img.src = data.image;
      wrap.style.display = "";
      if (closeBtn) closeBtn.style.display = "";
      if (label) label.textContent = _i18n("panels.live", "Live");
      // Prevent progress handler and _hidePreview from stomping this
      State._resultPreviewActive = true;
      State._previewShown = true;
    }

    // Also add to the session so Result → Canvas works. Live results JOIN
    // the session history (source:"live", data-URL entry) instead of
    // erasing it — intentional WP-L2 behavior change. No hash/infotext yet.
    State.sessionEntries.unshift(_newLiveEntry(data.image));
    _applySessionLimit();
    State.selectedOutputIdx = 0;
    renderOutputGallery();

    this._updateUI();

    // Completion-triggered next iteration (Krita pattern):
    // If canvas changed during generation, submit again immediately
    if (this.active) {
      this._scheduleCanvasCheck(0);
    }
  },

  _onStarted() {
    this.active = true;
    this._updateUI();
  },

  _onStopped() {
    this.active = false;
    this.generating = false;
    this.pending = false;
    this._hidePreviewLayer();
    this._updateUI();
  },

  _onBusy(isPending) {
    this.generating = true;
    this.pending = isPending;
    this._updateUI();
  },

  _onError(message) {
    this.generating = false;
    clearTimeout(this._watchdog);
    console.error("[Live] Error:", message);
    // LV2. Three failed frames in a row (out of memory, a missing model)
    // would otherwise fail again on every stroke; Live stops and says why.
    this._errors = (this._errors || 0) + 1;
    if (this.active && this._errors >= 3) {
      this._errors = 0;
      showToast(_i18n("live.toast.stopped", "Live stopped after three failed frames in a row: {message}", { message }), "error");
      this.stop();
      return;
    }
    showToast(`Live: ${message}`, "error");
    this._updateUI();
  },

  // A frame the server refused. It says why on the socket as well, so this
  // only makes sure the button does not stay on "generating" when the socket
  // is down; a refusal because the server's Live is off re-announces it.
  _submitFailed(e) {
    console.error("[Live] Submit error:", e);
    if (!this.active) return;
    if (/not active/i.test(String(e && e.message))) { this._reannounce(); return; }
    this.generating = false;
    clearTimeout(this._watchdog);
    this._updateUI();
  },

  // The server's Live is off while this page's is on: Studio restarted under
  // the page (crash recovery) or the socket reconnected. Start it again and
  // send the canvas as it is now. At most once every few seconds.
  async _reannounce() {
    if (!this.active || (this._reannouncedAt && Date.now() - this._reannouncedAt < 5000)) return;
    this._reannouncedAt = Date.now();
    try {
      await API.liveStart({ client: this._clientId });
      this.generating = false;
      this.lastHash = "";
      this._scheduleCanvasCheck(0);
    } catch (e) {
      console.error("[Live] Re-start failed:", e);
    }
  },

  // --- ADetailer management ---

  _adWasEnabled: false,

  _disableAD() {
    const check = document.getElementById("checkAD");
    const warning = document.getElementById("adLiveWarning");
    if (check) {
      this._adWasEnabled = check.classList.contains("checked");
      check.classList.remove("checked");
      check.style.pointerEvents = "none";
      check.style.opacity = "0.4";
    }
    if (warning) warning.style.display = "";
  },

  _restoreAD() {
    const check = document.getElementById("checkAD");
    const warning = document.getElementById("adLiveWarning");
    if (check) {
      if (this._adWasEnabled) check.classList.add("checked");
      check.style.pointerEvents = "";
      check.style.opacity = "";
    }
    if (warning) warning.style.display = "none";
  },

  // --- Preview ---
  // Live results display in the existing viewport preview pane,
  // not as a canvas layer. These are kept as no-ops for safety.
  _lastResult: null,

  _hidePreviewLayer() {
    // Hide the viewport preview overlay
    const wrap = document.getElementById("canvasPreviewWrap");
    if (wrap) wrap.style.display = "none";
    State._resultPreviewActive = false;
    State._previewShown = false;
  },

  // --- Apply (commit preview to layer) ---

  apply() {
    if (!this._lastResult) { showToast(_i18n("live.toast.noResult", "No Live result to apply"), "info"); return; }
    console.log("[Live] Applying result to canvas");
    displayOnCanvas(this._lastResult, { newLayer: true, layerName: "[Live]", undoLabel: "Live apply" });
    // Re-roll seed after apply
    this.rerollSeed();
  },

  // --- UI ---

  _updateUI() {
    const btn = document.getElementById("liveToggleBtn");
    if (btn) {
      btn.classList.toggle("active", this.active);
      // _i18n falls back to literal English if I18N hasn't loaded yet.
      // The data-i18n / data-i18n-title attrs on the markup let
      // applyToDom() keep the labels in sync on locale switch — but
      // since we mutate the button directly here, we update them too.
      if (!this.active) {
        btn.textContent = _i18n("live.toggle.start", "▶ Live");
        btn.title = _i18n("live.toggle.start.tooltip", "Start Live Painting");
        btn.dataset.i18n = "live.toggle.start";
        btn.dataset.i18nTitle = "live.toggle.start.tooltip";
      } else if (this.generating) {
        btn.textContent = _i18n("live.toggle.generating", "◉ Live");
        btn.title = _i18n("live.toggle.generating.tooltip", "Generating...");
        btn.dataset.i18n = "live.toggle.generating";
        btn.dataset.i18nTitle = "live.toggle.generating.tooltip";
      } else {
        btn.textContent = _i18n("live.toggle.stop", "■ Live");
        btn.title = _i18n("live.toggle.stop.tooltip", "Stop Live Painting");
        btn.dataset.i18n = "live.toggle.stop";
        btn.dataset.i18nTitle = "live.toggle.stop.tooltip";
      }
    }
    const applyBtn = document.getElementById("liveApplyBtn");
    if (applyBtn) applyBtn.disabled = !this.active;

    this._updateSeedDisplay();
  },

  _updateSeedDisplay() {
    const el = document.getElementById("liveSeed");
    if (el) el.textContent = this.seed >= 0 ? this.seed : "—";
  },
};

// Expose globally for WebSocket handler and canvas-core
window.Live = Live;


// ═══════════════════════════════════════════
// STATUS BAR
// ═══════════════════════════════════════════

// Translate helper for runtime-built strings. Re-exposed locally so the
// status bar / update banner / error icons read clearly without ?: chains
// at every call site.
const _i18n = (key, fallback, params) =>
  (window.I18N && window.I18N.t) ? window.I18N.t(key, fallback, params) : fallback;

const StatusBar = {
  // Track the most recent abstract status so we can re-render after a
  // locale change without the caller having to remember.
  _lastStatus: null,
  _lastModel: null,
  _lastModelMode: null, // "name" | "unloaded"

  setStatus(status) {
    const dot = document.getElementById("statusDot");
    const text = document.getElementById("statusText");
    if (!dot || !text) return;
    this._lastStatus = status;
    dot.className = "status-dot";
    switch (status) {
      case "ready":
        dot.classList.add("status-ready");
        text.textContent = _i18n("status.ready", "Ready");
        break;
      case "generating":
        dot.classList.add("status-generating");
        text.textContent = _i18n("status.generating", "Generating...");
        break;
      case "error":
        dot.classList.add("status-error");
        text.textContent = _i18n("status.disconnected", "Disconnected");
        break;
    }
  },

  setModel(name) {
    const el = document.getElementById("statusModel");
    if (el) {
      this._lastModel = name || null;
      this._lastModelMode = "name";
      el.textContent = name || _i18n("status.noModel", "No model");
      el.classList.remove("model-unloaded");
    }
  },

  setModelUnloaded() {
    const el = document.getElementById("statusModel");
    if (el) {
      this._lastModelMode = "unloaded";
      el.textContent = _i18n("status.modelUnloaded", "Model unloaded");
      el.classList.add("model-unloaded");
    }
  },

  setVRAM(allocated, reserved, total) {
    const el = document.getElementById("statusVRAM");
    if (!el) return;
    if (reserved == null || total == null) { el.textContent = ""; return; }
    // Reserved is the primary figure: with Neo's weight offloading and
    // memory-mapped safetensors, tensor-allocated legitimately undershoots
    // what users understand as "in use".
    el.textContent = `VRAM ${reserved.toFixed(1)} / ${total.toFixed(1)} GB`;
    // All three figures feed the hover tooltip (data-help on #statusVRAM)
    el.dataset.helpParams = JSON.stringify({
      alloc: (allocated ?? 0).toFixed(1),
      reserved: reserved.toFixed(1),
      total: total.toFixed(1),
    });
    // Color coding: green < 60%, amber 60-85%, red > 85%
    const pct = reserved / total;
    el.classList.remove("vram-low", "vram-mid", "vram-high");
    if (pct > 0.85) el.classList.add("vram-high");
    else if (pct > 0.6) el.classList.add("vram-mid");
    else el.classList.add("vram-low");
  },

  setDimensions(w, h) {
    const el = document.getElementById("statusDims");
    if (el) el.textContent = `${w} × ${h}`;
  },
};

// Re-render dynamic status-bar text on locale switch. The setStatus /
// setModel etc. methods cache their last call so we can replay them
// against the new locale without the page knowing what status it's in.
window.addEventListener("i18n:change", () => {
  if (StatusBar._lastStatus) StatusBar.setStatus(StatusBar._lastStatus);
  if (StatusBar._lastModelMode === "name") StatusBar.setModel(StatusBar._lastModel);
  else if (StatusBar._lastModelMode === "unloaded") StatusBar.setModelUnloaded();
});


// ═══════════════════════════════════════════
// TOAST NOTIFICATIONS
// ═══════════════════════════════════════════

function showToast(msg, type = "info") {
  // Remove any existing toasts
  document.querySelectorAll(".toast").forEach(t => t.remove());
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}


// ═══════════════════════════════════════════
// AUTO-UPDATE NOTIFICATION
// ═══════════════════════════════════════════

const UpdateBanner = {
  _el: null,
  _data: null,

  show(data) {
    this._data = data;
    if (this._el) this._el.remove();

    // i18n: pluralized banner text + button labels translate via I18N.t.
    // Plural rules differ across locales (DE/EN agree on 1 vs >1; FR
    // treats 0 as singular; etc.) \u2014 t.plural handles the lookup, with
    // English fallbacks as the second arg.
    const tp = (window.I18N && window.I18N.t && window.I18N.t.plural) ? window.I18N.t.plural : null;
    const fallback = "Update available \u2014 " + data.commits_behind +
      " new commit" + (data.commits_behind > 1 ? "s" : "");
    const bannerText = tp ? tp("update.available", data.commits_behind) : null;
    const finalText = (bannerText && bannerText !== "update.available") ? bannerText : fallback;

    const el = document.createElement("div");
    el.className = "update-banner";
    el.innerHTML = `
      <span class="update-banner-text">${finalText}</span>
      <button class="update-banner-btn update-details-btn" data-i18n="update.details">${_i18n("update.details", "Details")}</button>
      <button class="update-banner-btn update-apply-btn" data-i18n="update.apply">${_i18n("update.apply", "Update Now")}</button>
      <button class="update-banner-dismiss" data-i18n-title="update.dismiss" title="${_i18n("update.dismiss", "Dismiss")}">&times;</button>
    `;

    el.querySelector(".update-details-btn").onclick = () => this._showDetails();
    el.querySelector(".update-apply-btn").onclick = () => this._applyUpdate();
    el.querySelector(".update-banner-dismiss").onclick = () => this.hide();

    document.body.appendChild(el);
    this._el = el;

    // Re-render the pluralized banner text on locale switch. The button
    // labels are picked up automatically via data-i18n on applyToDom().
    this._localeListener = () => {
      if (!this._el || !this._data) return;
      const span = this._el.querySelector(".update-banner-text");
      if (span) {
        const tp2 = (window.I18N && window.I18N.t && window.I18N.t.plural) ? window.I18N.t.plural : null;
        const fb = "Update available \u2014 " + this._data.commits_behind +
          " new commit" + (this._data.commits_behind > 1 ? "s" : "");
        const bt = tp2 ? tp2("update.available", this._data.commits_behind) : null;
        span.textContent = (bt && bt !== "update.available") ? bt : fb;
      }
    };
    window.addEventListener("i18n:change", this._localeListener);

    // Also light up status bar indicator
    const ind = document.getElementById("statusUpdate");
    if (ind) { ind.style.display = ""; ind.onclick = () => this._showDetails(); }
  },

  hide() {
    if (this._el) { this._el.remove(); this._el = null; }
  },

  async _showDetails() {
    // Fetch fresh data if we don't have changelog
    let data = this._data;
    if (!data || !data.changelog) {
      try {
        data = await API.checkUpdate();
        if (data.error) { showToast(data.error, "error"); return; }
        if (!data.update_available) { showToast(I18N.t("toast.alreadyUpToDate", "Already up to date"), "success"); this.hide(); return; }
        this._data = data;
      } catch (e) { showToast(I18N.t("toast.updateCheckFailed", "Update check failed: {error}", {error: e.message}), "error"); return; }
    }

    // Build overlay
    const overlay = document.createElement("div");
    overlay.className = "update-overlay";
    overlay.innerHTML = `
      <div class="update-overlay-content">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
          <strong style="color:var(--text-1);font-size:13px;">Update Available</strong>
          <button class="update-banner-dismiss" title="Close">&times;</button>
        </div>
        <div style="font-size:11px;color:var(--text-3);margin-bottom:8px;">
          ${data.current_commit} &rarr; ${data.remote_commit} &mdash; ${data.commits_behind} commit${data.commits_behind > 1 ? "s" : ""} behind
        </div>
        <div style="font-size:11px;color:var(--text-4);margin-bottom:4px;">Changelog:</div>
        <div style="max-height:200px;overflow-y:auto;font-family:var(--mono);font-size:10px;color:var(--text-3);background:var(--bg-inset);border-radius:var(--radius);padding:8px;">
          ${(data.changelog || []).map(l => `<div style="padding:1px 0;">${_escapeHtml(l)}</div>`).join("") || "<em>No changelog available</em>"}
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end;">
          <button class="update-banner-btn update-close-btn">Close</button>
          <button class="update-banner-btn update-confirm-btn">Update Now</button>
        </div>
      </div>
    `;

    overlay.querySelector(".update-banner-dismiss").onclick = () => overlay.remove();
    overlay.querySelector(".update-close-btn").onclick = () => overlay.remove();
    overlay.querySelector(".update-confirm-btn").onclick = () => { overlay.remove(); this._applyUpdate(); };
    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });

    document.body.appendChild(overlay);
  },

  async _applyUpdate(edited) {
    // Render an in-place progress dialog instead of the old single
    // "Updating..." toast. The backend POST /studio/api/update is
    // synchronous and can take 30–120s; while it runs, we poll
    // GET /studio/api/update-status every 500ms for the current
    // phase + percentage and keep the UI live.
    const dlg = this._showProgressDialog();

    const PHASE_LABELS = {
      idle: "Preparing",
      checking: "Checking update",
      downloading: "Downloading",
      extracting: "Extracting",
      copying: "Copying files",
      finishing: "Finishing",
      restart: "Restart required",
      error: "Update failed",
    };
    const renderPhase = (phase, pct, message) => {
      const label = PHASE_LABELS[phase] || message || "Updating";
      dlg.label.textContent = label;
      const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
      dlg.bar.style.width = safePct + "%";
      dlg.pct.textContent = safePct + "%";
    };
    renderPhase("checking", 5);

    let stopPolling = false;
    const poll = async () => {
      while (!stopPolling) {
        try {
          const s = await API.updateStatus();
          if (s && s.phase) renderPhase(s.phase, s.pct, s.message);
        } catch (_) { /* transient — keep polling */ }
        await new Promise(r => setTimeout(r, 500));
      }
    };
    poll();

    try {
      const res = await API.applyUpdate(edited);
      stopPolling = true;
      // U4. The update changes files the owner edited, and nothing has been
      // touched yet: ask, then run it again with the answer.
      if (res && res.needs_choice) {
        dlg.overlay.remove();
        const answer = await this._askEdited(res.files || []);
        if (answer) this._applyUpdate(answer);
        return;
      }
      if (!res.ok) {
        renderPhase("error", 0, res.error || "Update failed");
        showToast(res.error || "Update failed", "error");
        // Leave the dialog open briefly so the user sees the failure.
        setTimeout(() => dlg.overlay.remove(), 2500);
        return;
      }
      renderPhase("restart", 100);
      // Replace dialog with a restart notice banner.
      dlg.overlay.remove();
      this.hide();
      const banner = document.createElement("div");
      banner.className = "update-banner update-restart-banner";
      banner.innerHTML = `
        <span class="update-banner-text">
          Updated to ${res.new_commit}. Restart the server to apply backend changes. Refresh browser for frontend changes.
        </span>
        <button class="update-banner-dismiss" title="Dismiss">&times;</button>
      `;
      // U4. Say what happened to the owner's edited files.
      const notes = [];
      if (res.backed_up && res.backed_up.length) {
        notes.push(_i18n("update.edited.backedUp", "Your copies of {files} were saved in the {folder} folder inside Studio's folder.",
          { files: res.backed_up.join(", "), folder: res.backup_folder || "update-backups" }));
      }
      if (res.kept && res.kept.length) {
        notes.push(_i18n("update.edited.keptWarning", "You kept your own {files}. This update also changed it, so Studio can't promise your version and the update work together. If something stops working, look there first.",
          { files: res.kept.join(", ") }));
      }
      if (notes.length) {
        const note = document.createElement("span");
        note.className = "update-banner-text update-edited-note";
        note.textContent = " " + notes.join(" ");
        banner.querySelector(".update-banner-text").after(note);
      }
      banner.querySelector(".update-banner-dismiss").onclick = () => banner.remove();
      document.body.appendChild(banner);
      this._el = banner;
    } catch (e) {
      stopPolling = true;
      renderPhase("error", 0, e.message);
      showToast(I18N.t("toast.updateFailed", "Update failed: {error}", {error: e.message}), "error");
      setTimeout(() => dlg.overlay.remove(), 2500);
    }
  },

  // U4. The update changes files the owner edited (Start-Studio.bat, most
  // likely). Their choice: take the new version, with their copy saved in
  // update-backups/ first, or keep theirs. Resolves "replace", "keep" or null.
  _askEdited(files) {
    return new Promise(resolve => {
      const overlay = document.createElement("div");
      overlay.className = "update-dialog-overlay";
      overlay.innerHTML = `
        <div class="update-dialog">
          <div class="update-dialog-title"></div>
          <div class="update-dialog-hint update-edited-text"></div>
          <ul class="update-edited-files"></ul>
          <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end;flex-wrap:wrap;">
            <button class="update-banner-btn" data-answer="">${_i18n("update.edited.cancel", "Cancel")}</button>
            <button class="update-banner-btn" data-answer="keep">${_i18n("update.edited.keep", "Keep mine")}</button>
            <button class="update-banner-btn" data-answer="replace">${_i18n("update.edited.replace", "Replace (back mine up)")}</button>
          </div>
        </div>
      `;
      overlay.querySelector(".update-dialog-title").textContent =
        _i18n("update.edited.title", "You changed some of Studio's files");
      overlay.querySelector(".update-edited-text").textContent =
        _i18n("update.edited.text", "This update also changes the files below. Replace them with the new version (your copies are saved in the update-backups folder inside Studio's folder first), or keep yours.");
      const list = overlay.querySelector(".update-edited-files");
      files.forEach(name => {
        const item = document.createElement("li");
        item.textContent = name;
        list.appendChild(item);
      });
      overlay.querySelectorAll("button[data-answer]").forEach(button => {
        button.onclick = () => { overlay.remove(); resolve(button.dataset.answer || null); };
      });
      document.body.appendChild(overlay);
    });
  },

  _showProgressDialog() {
    // Minimal modal: phase label, percentage, and a progress bar.
    // No cancel button — the backend update is non-cancellable and
    // killing it mid-extract would leave a half-applied tree.
    const overlay = document.createElement("div");
    overlay.className = "update-dialog-overlay";
    overlay.innerHTML = `
      <div class="update-dialog">
        <div class="update-dialog-title">Updating Forge Studio</div>
        <div class="update-dialog-phase">Preparing</div>
        <div class="update-dialog-bar-track"><div class="update-dialog-bar-fill"></div></div>
        <div class="update-dialog-pct">0%</div>
        <div class="update-dialog-hint">Please don't close the browser. The server will need a restart when this finishes.</div>
      </div>
    `;
    document.body.appendChild(overlay);
    return {
      overlay,
      label: overlay.querySelector(".update-dialog-phase"),
      bar:   overlay.querySelector(".update-dialog-bar-fill"),
      pct:   overlay.querySelector(".update-dialog-pct"),
    };
  },

  async check() {
    try {
      const data = await API.checkUpdate();
      if (data.error && !data.offline) { showToast(data.error, "error"); return; }
      if (data.update_available) {
        this.show(data);
      }
    } catch (_) { /* silently ignore network errors */ }
  },

  async manualCheck() {
    try {
      const data = await API.checkUpdate();
      if (data.error) { showToast(data.offline ? "Offline \u2014 cannot check for updates" : data.error, "error"); return; }
      if (data.update_available) {
        this.show(data);
      } else {
        showToast(I18N.t("toast.studioUpToDate", "Forge Studio is up to date"), "success");
      }
    } catch (e) { showToast(I18N.t("toast.updateCheckFailed", "Update check failed: {error}", {error: e.message}), "error"); }
  },
};


// ═══════════════════════════════════════════
// TEXT ENCODER MEMORY HELPERS
// ═══════════════════════════════════════════
//
// Studio remembers the user's last external Text Encoder AND VAE pick
// per model title, plus per architecture. Architecture-level memory lets
// us restore an Anima/Cosmos TE when the user returns to an Anima/Cosmos
// model after a detour through SDXL/Flux/etc., without ever carrying
// a Cosmos TE into an arch that didn't ask for it.
//
// Persisted shape (server preference "component_memory", v2):
//   {
//     version: 2,
//     by_model: { "<title>": { te: "<file>", vae: "<file>" | null } },
//     by_arch:  { "<arch>":  { te: "<file>", vae: "<file>" } }
//   }
//
// A model entry whose own `vae` is null records an explicit
// Automatic/None pick for that model: VAE fallback stops there, while
// the architecture memory other models rely on stays intact.
//
// Older builds wrote a flat `{ title: te }` object or a TE-only
// `{ by_model: { title: te }, by_arch: { arch: te } }`;
// _normalizeComponentMemory migrates both on read. The "unknown"
// architecture never reads or writes by_arch — two unrelated undetected
// models must not share components through it.

function _isUsableArch(arch) {
  return !!arch && !["unknown", "mock", "catalogue"].includes(arch);
}

function _normalizeComponentMemory(raw) {
  const out = { version: 2, by_model: {}, by_arch: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;

  const normEntry = (entry, allowNullVae) => {
    if (typeof entry === "string") return entry ? { te: entry } : null;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const e = {};
    if (typeof entry.te === "string" && entry.te) e.te = entry.te;
    if (typeof entry.vae === "string" && entry.vae) {
      e.vae = entry.vae;
    } else if (allowNullVae && entry.vae === null && "vae" in entry) {
      e.vae = null;
    }
    return Object.keys(e).length ? e : null;
  };

  let byModel = raw.by_model;
  let byArch = raw.by_arch;
  if (!byModel && !byArch) {
    // Legacy flat shape: title -> te filename
    byModel = raw;
    byArch = {};
  }
  if (byModel && typeof byModel === "object" && !Array.isArray(byModel)) {
    for (const title of Object.keys(byModel)) {
      const e = normEntry(byModel[title], true);
      if (e) out.by_model[title] = e;
    }
  }
  if (byArch && typeof byArch === "object" && !Array.isArray(byArch)) {
    for (const arch of Object.keys(byArch)) {
      if (!_isUsableArch(arch)) continue;
      const e = normEntry(byArch[arch], false);
      if (e) out.by_arch[arch] = e;
    }
  }
  return out;
}

function _ensureMemoryEntry(map, key) {
  if (!map[key] || typeof map[key] !== "object") map[key] = {};
  return map[key];
}

function _readComponentMemory() {
  try {
    return _normalizeComponentMemory(window.Prefs?.get("component_memory", {}));
  } catch (_) {
    return { version: 2, by_model: {}, by_arch: {} };
  }
}

function _writeComponentMemory(mem) {
  window.Prefs?.set("component_memory", mem || { version: 2, by_model: {}, by_arch: {} });
}

// Compatibility wrappers — TE-era call sites keep their names but read
// and write the shared v2 component store.
function _readTeMemory() {
  return _readComponentMemory();
}

function _writeTeMemory(mem) {
  _writeComponentMemory(mem);
}

function _optionExists(select, value) {
  return !!(select && value && [...select.options].some(o => o.value === value));
}

// Refresh an already-wrapped searchable select's trigger label after a
// programmatic .value set (no-op for native selects).
function _syncSelectUI(sel) {
  try { sel?._studioSSelHandle?.refresh?.(); } catch (_) {}
}

async function checkModelTE(title) {
  if (!title) return { needs_te: false, needs_vae: false, arch: "unknown" };
  try {
    return await fetch(
      API.base + "/studio/check_model_te?title=" + encodeURIComponent(title)
    ).then(r => r.json());
  } catch (_) {
    return { needs_te: false, needs_vae: false, arch: "unknown" };
  }
}

function rememberExternalTE(modelTitle, arch, teName) {
  if (!modelTitle || !teName || teName === "None") return;
  const mem = _readComponentMemory();
  _ensureMemoryEntry(mem.by_model, modelTitle).te = teName;
  if (_isUsableArch(arch)) _ensureMemoryEntry(mem.by_arch, arch).te = teName;
  _writeComponentMemory(mem);
}

// Remember the user's VAE pick for a model. A concrete name also updates
// architecture memory; null records the explicit Automatic/None opt-out
// for this model only (architecture memory stays untouched so other
// models of the same arch keep their fallback).
function rememberVAE(modelTitle, arch, vaeNameOrNull) {
  if (!modelTitle) return;
  const mem = _readComponentMemory();
  if (vaeNameOrNull === null) {
    _ensureMemoryEntry(mem.by_model, modelTitle).vae = null;
  } else if (vaeNameOrNull && vaeNameOrNull !== "Automatic" && vaeNameOrNull !== "None") {
    _ensureMemoryEntry(mem.by_model, modelTitle).vae = vaeNameOrNull;
    if (_isUsableArch(arch)) _ensureMemoryEntry(mem.by_arch, arch).vae = vaeNameOrNull;
  } else {
    return;
  }
  _writeComponentMemory(mem);
}

// Restore the TE dropdown for the given model with architecture-aware
// rules. Returns the /check_model_te payload so callers can update
// State._currentModelArch.
//
// reason:
//   "model-change" / "post-generation" — normal restore from memory
//   "te-change"      — user just picked a TE explicitly; keep teSelect.value
//                      if it's a valid option, else fall back to "None"
//   "workflow-apply" — workflow already wrote a value; same as te-change
//
// opts.previousArch — arch of the previously loaded model. If different
//   from the target arch, opts.preferredTE and the current teSelect.value
//   are ignored (only mem.by_model and mem.by_arch are consulted) so we
//   never carry e.g. a Cosmos TE across into Flux.
// opts.preferredTE  — caller-suggested TE name (e.g. the value captured
//   before populateDropdowns rebuilt the options).
async function restoreTextEncoderForModel(modelTitle, reason = "model-change", opts = {}) {
  const teRow = document.getElementById("textEncoderRow");
  const teSelect = document.getElementById("paramTextEncoder");
  if (!modelTitle || !teSelect) {
    State._currentModelCheck = null;
    KleinReferences.fromCheck(null);
    ControlNetPanel.fromCheck(null);
    RegionMethod.fromCheck(null);
    return { needs_te: false, needs_vae: false, arch: "unknown" };
  }

  // The probe answers for real now: /studio/check_model_te resolves the
  // opaque catalogue id through the model-root registry and reads the
  // checkpoint header, so a checkpoint that bundles its own CLIP reports
  // needs_te:false and the Extension's own branch below hides this row.
  // A lifecycle short-circuit used to force the row visible here because
  // the probe was a constant -- it hid the row for EVERY model while Load
  // went on asking for a text encoder, so Load was unreachable through the
  // UI. Fixing the probe removed the reason for the override.
  const check = await checkModelTE(modelTitle);
  // ON3: what `_generateBlocker` asks before a job is submitted.
  State._currentModelCheck = check;
  // KR1. Whether this checkpoint takes Klein reference images; shown or
  // hidden by `_applyArchRules`, which every caller runs next.
  KleinReferences.fromCheck(check);
  // CN1. Whether this checkpoint takes ControlNet, or Klein's references.
  ControlNetPanel.fromCheck(check);
  // RG2. Attention Couple only on SD 1.5 / SDXL.
  RegionMethod.fromCheck(check);
  const needsTE = !!check.needs_te;
  const arch = check.arch || "unknown";

  if (!needsTE) {
    if (teRow) teRow.style.display = "none";
    teSelect.value = "None";
    return check;
  }

  if (teRow) teRow.style.display = "";

  // For explicit user/workflow/session/preflight-driven values, keep what's
  // already set (it may match a value that was just programmatically
  // restored from the workflow or session) and only fall back to "None" if
  // it no longer exists. Architecture memory must NOT clobber an explicitly
  // chosen TE.
  if (reason === "workflow-apply" || reason === "session-restore"
      || reason === "generation-preflight" || reason === "te-change") {
    if (!_optionExists(teSelect, teSelect.value)) {
      // A saved TE whose file was removed since save shouldn't break
      // generation — warn and drop to bundled instead of leaving a
      // phantom selection that doesn't actually load.
      if ((reason === "session-restore" || reason === "generation-preflight")
          && teSelect.value && teSelect.value !== "None") {
        showToast(
          _i18n("toast.te.savedMissing", "Saved text encoder not found; using None"),
          "info",
        );
      }
      teSelect.value = "None";
    }
    return check;
  }

  const mem = _readComponentMemory();
  const previousArch = opts.previousArch || null;
  // Carry the current/preferred TE only on a CONFIRMED same-architecture
  // transition. An unknown architecture on either side is not proof of a
  // match — two undetected models must not share components.
  const sameArch = _isUsableArch(previousArch) && _isUsableArch(arch)
      && previousArch === arch;

  const candidates = [];
  // Exact model memory is always safest.
  candidates.push(mem.by_model?.[modelTitle]?.te);
  // Same architecture can reuse the currently selected/preferred TE.
  if (sameArch) {
    candidates.push(opts.preferredTE);
    if (teSelect.value !== "None") candidates.push(teSelect.value);
  }
  // Architecture-level memory is allowed for a usable target arch only.
  if (_isUsableArch(arch)) {
    candidates.push(mem.by_arch?.[arch]?.te);
  }

  const restored = candidates.find(v => v && v !== "None" && _optionExists(teSelect, v));

  if (restored) {
    teSelect.value = restored;
  } else {
    teSelect.value = "None";
    if ((State._textEncoderList || []).length > 0) {
      showToast(
        _i18n("toast.te.needed", "This model needs a text encoder — select one above"),
        "info",
      );
    }
  }

  return check;
}

// Restore the VAE dropdown for the given model with the same
// architecture-aware rules as restoreTextEncoderForModel. The VAE row is
// visible for every architecture; "Automatic" is the neutral state.
//
// reason:
//   "model-change" / "post-generation" — normal restore from memory
//   "workflow-apply" / "session-restore" / "generation-preflight" /
//   "vae-change" — an explicit value is already in the dropdown; keep it
//                  and only fall back to Automatic if it no longer exists
//
// opts.previousArch — arch of the previously loaded model.
// opts.preferredVAE — caller-captured value from before an options rebuild.
// opts.check        — existing /check_model_te payload (avoids a refetch).
//
// Returns true when a decision was made that later fallbacks (e.g.
// /studio/current_vae) must not overwrite — memory hit, explicit
// Automatic sentinel, or missing-file degrade; false when there was no
// memory to apply. Never guesses a VAE.
async function restoreVAEForModel(modelTitle, reason = "model-change", opts = {}) {
  const vaeSelect = document.getElementById("paramVAE");
  if (!modelTitle || !vaeSelect) return false;

  const check = opts.check || await checkModelTE(modelTitle);
  const arch = check.arch || "unknown";

  // Explicit user/workflow/session/preflight-driven values win over
  // memory — only degrade a selection whose file no longer exists.
  if (reason === "workflow-apply" || reason === "session-restore"
      || reason === "generation-preflight" || reason === "vae-change") {
    if (!_optionExists(vaeSelect, vaeSelect.value)) {
      if ((reason === "session-restore" || reason === "generation-preflight")
          && vaeSelect.value && vaeSelect.value !== "Automatic" && vaeSelect.value !== "None") {
        showToast(
          _i18n("toast.vae.savedMissing", "Saved VAE not found; using current/default VAE"),
          "info",
        );
      }
      vaeSelect.value = "Automatic";
      _syncSelectUI(vaeSelect);
    }
    return true;
  }

  const mem = _readComponentMemory();
  const entry = mem.by_model?.[modelTitle];

  // 1. Exact model memory (including the explicit Automatic opt-out).
  if (entry && Object.prototype.hasOwnProperty.call(entry, "vae")) {
    if (entry.vae === null) {
      // User explicitly chose Automatic/None for this model — stop all
      // fallback here; architecture memory stays for other models.
      vaeSelect.value = "Automatic";
      _syncSelectUI(vaeSelect);
      return true;
    }
    if (_optionExists(vaeSelect, entry.vae)) {
      vaeSelect.value = entry.vae;
      _syncSelectUI(vaeSelect);
      return true;
    }
    // Remembered file was deleted — degrade to the explicit opt-out so
    // the phantom name can't resurface on the next restore.
    showToast(
      _i18n("toast.vae.savedMissing", "Saved VAE not found; using current/default VAE"),
      "info",
    );
    vaeSelect.value = "Automatic";
    _syncSelectUI(vaeSelect);
    const memW = _readComponentMemory();
    _ensureMemoryEntry(memW.by_model, modelTitle).vae = null;
    _writeComponentMemory(memW);
    return true;
  }

  // 2. Confirmed same-architecture carry. An unknown architecture on
  //    either side is not proof of a match.
  const previousArch = opts.previousArch || null;
  const sameArch = _isUsableArch(previousArch) && _isUsableArch(arch)
      && previousArch === arch;
  if (sameArch) {
    const carry = [opts.preferredVAE, vaeSelect.value].find(
      v => v && v !== "Automatic" && v !== "None" && _optionExists(vaeSelect, v));
    if (carry) {
      vaeSelect.value = carry;
      _syncSelectUI(vaeSelect);
      return true;
    }
  }

  // 3. Architecture memory (usable target arch only).
  if (_isUsableArch(arch)) {
    const archVae = mem.by_arch?.[arch]?.vae;
    if (archVae && _optionExists(vaeSelect, archVae)) {
      vaeSelect.value = archVae;
      _syncSelectUI(vaeSelect);
      return true;
    }
  }

  // 4. No candidate — never guess a VAE.
  vaeSelect.value = "Automatic";
  _syncSelectUI(vaeSelect);
  if (check.needs_vae) {
    showToast(
      _i18n("toast.vae.needed", "This model needs a VAE — select one above"),
      "info",
    );
  }
  return false;
}


// ═══════════════════════════════════════════
// POPULATE DROPDOWNS FROM API
// ═══════════════════════════════════════════

// Per-role status for the model selectors, cached from /studio/model_roots so
// an empty dropdown can say WHY it is empty. Section 13: "Unconfigured", "No
// models found" and "Folder unavailable" are three different situations and
// must not collapse into one blank list.
const _MODEL_ROOT_STATE = { checkpoint: null, text_encoder: null, vae: null, configured: false };

async function refreshModelRootStates() {
  try {
    const response = await fetch(API.base + "/studio/model_roots");
    const document_ = await response.json();
    _MODEL_ROOT_STATE.configured = !!document_.configured;
    (document_.roles || []).forEach(entry => { _MODEL_ROOT_STATE[entry.role] = entry; });
  } catch (_) {
    // Leave the previous view rather than claiming everything is unconfigured.
  }
  return _MODEL_ROOT_STATE;
}
window.refreshModelRootStates = refreshModelRootStates;

// Adds a single disabled placeholder option describing an empty/limited list.
// Never removes real entries: a truncated list still shows every model it got.
function _applySelectorState(select, entries, role) {
  if (!select) return;
  const status = _MODEL_ROOT_STATE[role];
  const count = Array.isArray(entries) ? entries.length : 0;
  let note = "";
  if (_MODEL_ROOT_STATE.configured && status) {
    // ON3: model folders are one list now, so the wording is about the
    // owner's folders rather than one folder per kind.
    if (status.status === "not_configured") {
      note = _i18n("selector.noFolders", "No model folders yet — add one in Settings");
    } else if (status.status === "refused" || status.status === "unreachable") {
      note = _i18n("selector.unavailable", "Folder unavailable — check Settings");
    } else if (!count) {
      note = _i18n("selector.noneInFolders", "None found in your model folders");
    } else if (status.truncated) {
      note = _i18n("selector.truncated", "{n} shown — folder contains more", { n: count });
    }
  } else if (!count) {
    note = _i18n("selector.none", "No models available");
  }
  select.dataset.selectorState = note ? (status?.status || "empty") : "ready";
  if (!note) return;
  const option = document.createElement("option");
  option.disabled = true;
  option.textContent = note;
  option.value = "";
  if (count) {
    // Informational only (truncation): keep it last so it cannot be selected
    // first or mistaken for a model.
    select.appendChild(option);
  } else {
    select.insertBefore(option, select.firstChild);
    select.value = "";
  }
}

// ON3. Why a list of one kind of model is empty, in words the owner can act
// on: no model folders yet, folders Studio cannot read, or none of that kind
// in them. Shared by the LoRA browser and the ControlNet and Auto Detail
// lists, from the same per-role status the model selectors use.
function studioEmptyListText(role, kindKey, kindFallback) {
  const status = _MODEL_ROOT_STATE[role];
  if (!status || status.status === "not_configured") {
    return _i18n("empty.noFolders", "No model folders yet — add one in Settings → General → Model folders");
  }
  if (status.status === "refused" || status.status === "unreachable") {
    return _i18n("empty.unavailable", "Your model folders can’t be read right now — check Settings → General → Model folders");
  }
  return _i18n("empty.noneFound", "No {kind} in your model folders", { kind: _i18n(kindKey, kindFallback) });
}
window.studioEmptyListText = studioEmptyListText;

// ON3. What stops Generate, said before anything is submitted. The server
// refused a job with no model as "No warm model session is ready for a
// job"; a model that needs a text encoder or a VAE it was not given failed
// later, inside the load. Never guesses a component (the Extension's rule,
// `restoreVAEForModel`): it says which box to fill.
function _generateBlocker() {
  const model = (document.getElementById("paramModel")?.value || "").trim();
  if (!model || model === "None") {
    if (!(State.models || []).length) {
      return { text: studioEmptyListText("checkpoint", "empty.kind.checkpoint", "checkpoints"), focus: null };
    }
    return { text: _i18n("generate.needModel", "Choose a model in the Model box first"), focus: "paramModel" };
  }
  const check = State._currentModelCheck;
  if (check && check.needs_te) {
    const te = document.getElementById("paramTextEncoder")?.value || "";
    if (!te || te === "None") {
      return {
        text: (State._textEncoderList || []).length
          ? _i18n("generate.needTe", "This model needs a text encoder — choose one in the Text encoder box")
          : _i18n("generate.needTeNone", "This model needs a text encoder, and none was found in your model folders"),
        focus: "paramTextEncoder",
      };
    }
  }
  if (check && check.needs_vae) {
    const select = document.getElementById("paramVAE");
    const vae = select?.value || "";
    if (!vae || vae === "Automatic" || vae === "None") {
      const available = [...(select?.options || [])].some(o => o.value && !o.disabled
        && o.value !== "Automatic" && o.value !== "None");
      return {
        text: available
          ? _i18n("generate.needVae", "This model needs a VAE — choose one in the VAE box")
          : _i18n("generate.needVaeNone", "This model needs a VAE, and none was found in your model folders"),
        focus: "paramVAE",
      };
    }
  }
  return null;
}

async function populateDropdowns() {
  await refreshModelRootStates();
  try {
    const [models, samplers, schedulers, upscalers] = await Promise.all([
      API.models(),
      API.samplers(),
      API.schedulers(),
      API.upscalers().catch(() => []),
    ]);

    State.models = models;
    State.samplers = samplers;
    State.schedulers = schedulers;
    State.upscalers = upscalers;

    // Preserve current selection across rebuild if the value still exists.
    const restoreSelection = (el, prev) => {
      if (prev && [...el.options].some(o => o.value === prev)) {
        el.value = prev;
      }
    };

    // Defaults / session-restore stashes the intended value in
    // dataset.pendingValue when the dropdown's options haven't been
    // populated yet. We honor that BEFORE the live .value when re-
    // populating, otherwise the rebuilt <option selected> for the HTML
    // default wins and the user's saved choice is silently discarded.
    const _pickPrev = (el) => el.dataset.pendingValue || el.value;

    // Model selector in settings.
    //
    // The native option's `value` keeps Forge's full title (with the
    // trailing [hash] suffix Forge expects when matching the
    // checkpoint). The visible label drops the hash — long titles
    // were both crowding the trigger and making model rows hard to
    // scan in the dropdown. The hash is still available in the
    // PNG/JPEG metadata that Forge writes alongside the image.
    const _stripModelHash = (s) => String(s || "").replace(/\s*\[[0-9a-fA-F]{8,16}\]\s*$/, "");
    // Two payload shapes reach here. The profile-backed shape carries
    // `title`; the catalogue-backed shape carries `model_id` + `name` and
    // deliberately no path. Read both, and never fall through to
    // `undefined` -- an earlier version used m.title unconditionally and
    // rendered "undefined" for every catalogued model.
    const _checkpointOption = (m) => {
      const value = m.model_id || m.title || m.name || "";
      const label = _stripModelHash(m.name || m.title || value);
      return `<option value="${_escapeHtml(value)}">${_escapeHtml(label)}</option>`;
    };
    // MF1. The three checkpoint lists group by the folder a model sits in
    // (`folder`, from `/studio/models`): the top level first and without a
    // header, then one folding header per folder. A list with no folders
    // is the flat list it always was. Neo and the Extension named the
    // folder in the label ("Anima/x.safetensors"); this keeps the label
    // the file's own name and puts the folder in the header.
    const _checkpointOptionsHtml = (list) => {
      const group = window.StudioSearchableSelect?.groupByFolder;
      if (!group) return list.map(_checkpointOption).join("");
      return group(list, m => m.folder).map(({ folder, items }) => {
        const options = items.map(_checkpointOption).join("");
        if (!folder) return options;
        const label = _escapeHtml(folder).replace(/"/g, "&quot;");
        return `<optgroup label="${label}" data-collapsible>${options}</optgroup>`;
      }).join("");
    };
    const _searchOpts = (placeholder) => ({
      placeholder,
      searchPlaceholder: _i18n("ui.controlnet.filterModels", "Filter models…"),
    });
    const modelSelect = document.getElementById("paramModel");
    if (modelSelect) {
      const prev = _pickPrev(modelSelect);
      modelSelect.innerHTML = _checkpointOptionsHtml(models);
      _applySelectorState(modelSelect, models, "checkpoint");
      restoreSelection(modelSelect, prev);
      delete modelSelect.dataset.pendingValue;
      // attach is idempotent — second call returns existing handle.
      window.StudioSearchableSelect?.attach(modelSelect, _searchOpts("— Select model —"));
    }

    // The sampler and scheduler dropdowns are filled by `_loadRegistries`
    // from /api/registries, NOT here -- for exactly the reason spelled out
    // for the upscaler below, which is the same defect two elements over and
    // was fixed there first.
    //
    // This filler drew from /studio/samplers and /studio/schedulers, which
    // answered with a hardcoded pair -- "DPM++ 2M SDE", "Euler a", "Karras",
    // "Simple" -- while the engine dispatches twenty-one samplers and
    // seventeen schedulers. Two fillers on one element is a race decided by
    // whichever ran last, and `populateDropdowns` runs again on a model-root
    // save and on several post-generation paths. So the owner watched the
    // real list arrive after the first generation and then be REPLACED by the
    // stub pair on the next one, which is how this was found.
    //
    // Removed rather than reordered. Making the stub lose the race would
    // leave a second source of truth that wins whenever the timing changes.
    // The routes themselves now serve the real registry as well, so there is
    // no hardcoded list left to come back through another caller.

    // The Hires upscaler dropdown is filled by `_loadRegistries` from
    // /api/registries, NOT here. Two fillers on one element is a race decided
    // by whichever ran last, and they disagreed: this one offered a single
    // hardcoded "Latent" while the engine has SIX latent modes, and it drew
    // its image list from /studio/upscalers rather than from what Neo will
    // actually dispatch.
    //
    // The registry is the honest source: it reports latent and image upscalers
    // SEPARATELY, which matters because the Hires adapter takes a different
    // path for each.
    //
    // The standalone Upscale dropdown moved there for the same reason, and one
    // worse: this filler pre-SELECTED "R-ESRGAN 4x+" on an install that has no
    // upscaler by that name, so the panel opened already showing a choice the
    // engine could never honour.

    // Hires Fix checkpoint dropdown — same hash-stripping treatment
    // as the main model selector. Value retains Forge's full title.
    // MH1: it reaches the engine now, as `hires.model` (HiresModel).
    const hrCheckpoint = document.getElementById("paramHrCheckpoint");
    if (hrCheckpoint) {
      const prev = _pickPrev(hrCheckpoint);
      hrCheckpoint.innerHTML =
        `<option value="Same">${_escapeHtml(_i18n("ui.hires.sameAsBase", "Same as base"))}</option>` +
        _checkpointOptionsHtml(models);
      restoreSelection(hrCheckpoint, prev);
      delete hrCheckpoint.dataset.pendingValue;
      // Wrapped here, like the Model list, so its folders fold too. Before
      // MF1 only a defaults/session restore wrapped it, so it was a native
      // list on some starts and a searchable one on others.
      window.StudioSearchableSelect?.attach(hrCheckpoint,
        _searchOpts(_i18n("ui.hires.sameAsBase", "Same as base")));
    }

    // MH2. The Refiner's checkpoint: the same list; the server refuses one
    // of another family before any step runs (`refiner_port.RefinerSwap.check`).
    const refinerCheckpoint = document.getElementById("paramRefinerCheckpoint");
    if (refinerCheckpoint) {
      const prev = _pickPrev(refinerCheckpoint);
      refinerCheckpoint.innerHTML =
        `<option value="">${_escapeHtml(_i18n("ui.refiner.choose", "Choose a checkpoint"))}</option>` +
        _checkpointOptionsHtml(models);
      restoreSelection(refinerCheckpoint, prev);
      delete refinerCheckpoint.dataset.pendingValue;
      window.StudioSearchableSelect?.attach(refinerCheckpoint,
        _searchOpts(_i18n("ui.refiner.choose", "Choose a checkpoint")));
    }

    // Sync the searchable-select trigger label after a programmatic
    // value-set. The MutationObserver inside the searchable-select only
    // catches HTML attribute changes; setting select.value is a property
    // change so the trigger displays a stale label otherwise.
    const _syncSearchable = (sel) => {
      // Refresh an already-wrapped searchable select's trigger label after a
      // programmatic .value set. Guarded on the existing wrapper handle so
      // this never *attaches* a plain select as a side effect — VAE/TE stay
      // native unless the defaults/session restore path wrapped them.
      try { sel?._studioSSelHandle?.refresh?.(); } catch (_) {}
    };

    // Status bar — fetch actual loaded model. At Studio boot Forge may
    // not have finished loading the actual model yet (FakeInitialModel
    // placeholder), so /studio/current_model returns an empty title.
    // We do a fast first attempt + a few delayed retries; whichever
    // attempt first sees a real title wins, and only updates the
    // dropdown if the user hasn't manually changed it in between.
    const _initialModelValue = modelSelect ? modelSelect.value : "";
    const _applyCurrentModel = (currentTitle) => {
      if (!currentTitle) return false;
      StatusBar.setModel(currentTitle.split("[")[0].trim());
      if (modelSelect && modelSelect.value !== currentTitle
          && [...modelSelect.options].some(o => o.value === currentTitle)) {
        // Only override the dropdown if the user hasn't changed it
        // since boot. Comparing against _initialModelValue guards
        // against clobbering a manual selection during a slow retry.
        if (modelSelect.value === _initialModelValue) {
          modelSelect.value = currentTitle;
          _syncSearchable(modelSelect);
        }
      } else if (modelSelect && modelSelect.value === currentTitle) {
        _syncSearchable(modelSelect);  // value already right, just refresh label
      }
      return true;
    };
    let _gotCurrentModel = false;
    try {
      const current = await fetch(API.base + "/studio/current_model").then(r => r.json());
      _gotCurrentModel = _applyCurrentModel(current.title || "");
      if (!_gotCurrentModel && models.length) {
        StatusBar.setModel(models[0].title.split("[")[0].trim());
      }
    } catch (_) {
      // Fallback to sdapi options
      try {
        const opts = await fetch(API.base + "/sdapi/v1/options").then(r => r.json());
        _gotCurrentModel = _applyCurrentModel(opts.sd_model_checkpoint || "");
      } catch (__) {
        if (models.length) StatusBar.setModel(models[0].title.split("[")[0].trim());
      }
    }
    // Retry loop for boot-time race: Forge finishes loading the model
    // after Studio's initial fetch. Up to ~12s of polling at 1s intervals.
    if (!_gotCurrentModel && modelSelect) {
      let _attempts = 0;
      const _tick = () => {
        if (++_attempts > 12) return;
        // Stop retrying if the user has manually picked a model.
        if (modelSelect.value !== _initialModelValue) return;
        fetch(API.base + "/studio/current_model")
          .then(r => r.json())
          .then(c => {
            if (!_applyCurrentModel(c.title || "")) {
              setTimeout(_tick, 1000);
            }
          })
          .catch(() => setTimeout(_tick, 1000));
      };
      setTimeout(_tick, 1000);
    }

    console.log(`[Studio] Loaded ${models.length} models, ${samplers.length} samplers, ${upscalers.length} upscalers`);

    // Snapshot model+TE BEFORE the async TE rebuild can clobber the
    // dropdown. We use these both as a preservation hint for
    // restoreTextEncoderForModel() and to persist the user's current
    // pick into TE memory so refresh cycles never lose it.
    const modelBeforePopulate = document.getElementById("paramModel")?.value || "";
    const teBeforePopulate = document.getElementById("paramTextEncoder")?.value || "None";
    const previousArchForRestore = State._currentModelArch || null;
    if (modelBeforePopulate && teBeforePopulate !== "None") {
      // Fire-and-forget; rememberExternalTE is a no-op if arch is unknown.
      checkModelTE(modelBeforePopulate).then(c => {
        rememberExternalTE(modelBeforePopulate, c.arch, teBeforePopulate);
      });
    }

    // VAE dropdown (async, non-blocking).
    //
    // Restore priority: a session/defaults-stashed value (pendingValue)
    // wins, then per-model/arch component memory for the selected model,
    // then /studio/current_vae. current_vae reflects what Forge has loaded
    // *right now*, which at boot is the default — letting it speak first
    // would silently stomp the user's saved VAE before the post-restore
    // sync can re-apply it, and it must never overwrite a successful
    // per-model memory restore.
    const vaeBeforePopulate = document.getElementById("paramVAE")?.value || "";
    if (modelBeforePopulate && vaeBeforePopulate
        && vaeBeforePopulate !== "Automatic" && vaeBeforePopulate !== "None") {
      // Fire-and-forget stash mirroring the TE snapshot above, so refresh
      // cycles never lose the current concrete pick.
      checkModelTE(modelBeforePopulate).then(c => {
        rememberVAE(modelBeforePopulate, c.arch, vaeBeforePopulate);
      });
    }
    fetch(API.base + "/studio/vaes").then(r => r.json()).then(async vaes => {
      const vaeSelect = document.getElementById("paramVAE");
      if (!vaeSelect) return;
      const pendingVAE = vaeSelect.dataset.pendingValue || "";
      // The option VALUE is the opaque catalogue id, never a filename and
      // never a path. The label is the sanitized display name. Entries with
      // no id (the "Automatic" sentinel, and the pre-catalogue payload shape)
      // fall back to the name so both shapes keep working.
      vaeSelect.innerHTML = vaes.map(v =>
        `<option value="${_escapeHtml(v.model_id || v.name)}">${_escapeHtml(v.name)}</option>`
      ).join("");
      // "Automatic" is always present, so count only real catalogue entries
      // when deciding whether this folder produced anything.
      _applySelectorState(vaeSelect, vaes.filter(v => v.model_id && v.model_id !== "Automatic"), "vae");
      delete vaeSelect.dataset.pendingValue;

      // Priority 1: honor an explicit session/defaults-stashed value —
      // memory must not clobber it ("session-restore" semantics).
      if (pendingVAE) {
        if (_optionExists(vaeSelect, pendingVAE)) {
          vaeSelect.value = pendingVAE;
        } else {
          // A saved VAE that no longer exists shouldn't block generation.
          showToast(
            _i18n("toast.vae.savedMissing", "Saved VAE not found; using current/default VAE"),
            "info",
          );
          vaeSelect.value = "Automatic";
        }
        _syncSearchable(vaeSelect);
        return;
      }

      // Priority 2: per-model/arch component memory for the selected model.
      const currentModel = document.getElementById("paramModel")?.value || modelBeforePopulate;
      if (currentModel) {
        const decided = await restoreVAEForModel(currentModel, "model-change", {
          previousArch: previousArchForRestore,
          preferredVAE: vaeBeforePopulate,
        });
        _syncSearchable(vaeSelect);
        if (decided) return;
      }

      // Priority 3: fall back to whatever Forge actually has loaded.
      fetch(API.base + "/studio/current_vae").then(r => r.json()).then(current => {
        if (current.name && _optionExists(vaeSelect, current.name)) {
          vaeSelect.value = current.name;
          _syncSearchable(vaeSelect);
        }
      }).catch(() => {});
    }).catch(() => {});

    // Text Encoder dropdown (async, non-blocking). The restore call MUST
    // come after innerHTML rebuild — otherwise replacing the <option>s
    // wipes whatever value was just selected.
    fetch(API.base + "/studio/text_encoders").then(r => r.json()).then(async teList => {
      const teSelect = document.getElementById("paramTextEncoder");
      // A session/defaults-stashed TE (pendingValue) is an explicit user
      // choice and must not be clobbered by per-model/arch memory. When
      // present we restore it verbatim via "session-restore"; otherwise we
      // fall back to the normal memory-driven "model-change" path.
      const pendingTE = teSelect?.dataset.pendingValue || "";
      const savedTE = pendingTE || teBeforePopulate || "None";
      if (teSelect) {
        // Tolerates both the historical bare-string payload and the catalogue
        // objects, so a host without configured roots is unaffected.
        teSelect.innerHTML = '<option value="None">None (bundled)</option>' +
          teList.map(te => {
            const name = typeof te === "string" ? te : te.name;
            const value = typeof te === "string" ? te : (te.model_id || te.name);
            return `<option value="${_escapeHtml(value)}">${_escapeHtml(name)}</option>`;
          }).join("");
        // "None (bundled)" is always present; state reflects the folder only.
        _applySelectorState(teSelect, teList, "text_encoder");
      }
      // Cache the list so model-change handler can check if any TEs exist
      State._textEncoderList = teList;

      const currentModel = document.getElementById("paramModel")?.value || modelBeforePopulate;
      if (currentModel && teSelect) {
        const reason = pendingTE ? "session-restore" : "model-change";
        // Seed the value first so the session-restore branch of
        // restoreTextEncoderForModel keeps it (it only downgrades to
        // "None" if the saved option no longer exists).
        if (reason === "session-restore") teSelect.value = savedTE;
        const check = await restoreTextEncoderForModel(currentModel, reason, {
          preferredTE: savedTE,
          previousArch: previousArchForRestore,
        });
        State._currentModelArch = check.arch || "unknown"; _refreshTokenCountSoon();
        _applyArchRules(State._currentModelArch);
        delete teSelect.dataset.pendingValue;
        _syncSearchable(teSelect);
      } else if (teSelect) {
        delete teSelect.dataset.pendingValue;
      }
    }).catch(() => { State._textEncoderList = []; });

    // ADetailer model dropdowns (async, non-blocking)
    API.adModels().then(adModels => {
      [1, 2, 3].forEach(n => {
        const sel = document.getElementById(`paramAD${n}Model`);
        if (sel) {
          // Restore session-saved value (stashed in data-pending-value by _applyDefaults)
          const savedVal = sel.dataset.pendingValue || sel.value;
          // Word Detail (owner, 2026-10-16): "Words…" finds the region from
          // the job's own heatmap capture instead of a detector file.
          sel.innerHTML = adModels.map(m =>
            `<option value="${m.name}">${m.name}</option>`
          ).join("") + `<option value="${AD_WORDS}">Words…</option>`;
          // ON3: no detector files -- Words… still works -- says why.
          if (!adModels.length) {
            const note = document.createElement("option");
            note.disabled = true;
            note.value = "";
            note.textContent = studioEmptyListText("adetailer", "empty.kind.adetailer", "detectors");
            sel.insertBefore(note, sel.firstChild);
          }
          // Restore saved value if it exists in the new options, otherwise
          // default slot 1 to face_yolo (slots 2/3 stay at first option)
          if (savedVal && [...sel.options].some(o => o.value === savedVal)) {
            sel.value = savedVal;
          } else if (n === 1) {
            const faceOpt = [...sel.options].find(o => o.value.includes("face_yolo"));
            if (faceOpt) sel.value = faceOpt.value;
          }
          _syncADWordsRow(n);
          if (!sel.dataset.wordsBound) {
            sel.dataset.wordsBound = "1";
            sel.addEventListener("change", () => _syncADWordsRow(n));
          }
        }
      });
    }).catch(() => {});

    // ControlNet model + preprocessor dropdowns (async, non-blocking). CN1.
    ControlNetPanel.loadLists().catch(() => {});
    // MH1. The Hires model's Text Encoder and VAE take the main box's lists.
    HiresModel.refresh("populate").catch(() => {});
  } catch (e) {
    console.error("[Studio] Failed to load resources:", e);
    showToast(I18N.t("toast.connectionFailed", "Failed to connect to Forge backend"), "error");
  }
}


// ═══════════════════════════════════════════
// GENERATION
// ═══════════════════════════════════════════

// Generation preflight: reconcile Forge's actually-loaded components with
// the UI selection before generating. Dropdowns can be restored from
// session/defaults/workflow while Forge still holds stale (or no) external
// TE/VAE — generating then silently uses the wrong components. We compare
// /studio/model_status against the selected model/VAE/TE and only reload on
// a real mismatch (so the common already-matching case costs one GET).
// Returns true when it's safe to generate, false if a required load failed.
async function ensureSelectedComponentsLoadedForGenerate() {
  const title = document.getElementById("paramModel")?.value || "";
  if (!title) return true;  // nothing selected — let generation proceed/fail as before

  const teVal = document.getElementById("paramTextEncoder")?.value || "None";
  const vaeVal = document.getElementById("paramVAE")?.value || "";

  const _norm = (s) => String(s == null ? "" : s).trim();
  const _teIsNone = (v) => { const n = _norm(v); return !n || n === "None" || n === "Bundled"; };
  const _vaeIsAuto = (v) => { const n = _norm(v); return !n || n === "Automatic" || n === "None"; };

  let status = null;
  try {
    status = await fetch(API.base + "/studio/model_status").then(r => r.json());
  } catch (_) {
    status = null;  // status unavailable — fall through to a best-effort load
  }

  let mismatch = false;
  if (!status || !status.loaded) {
    mismatch = true;
  } else {
    if (_norm(status.title) !== _norm(title)) mismatch = true;

    // external_text_encoder / external_vae are display names (or null).
    const backendTE = status.external_text_encoder;
    if (_teIsNone(teVal)) {
      if (backendTE) mismatch = true;            // backend holds a TE we don't want
    } else if (_norm(backendTE) !== _norm(teVal)) {
      mismatch = true;
    }

    const backendVAE = status.external_vae;
    if (_vaeIsAuto(vaeVal)) {
      if (backendVAE) mismatch = true;           // backend holds a VAE we don't want
    } else if (_norm(backendVAE) !== _norm(vaeVal)) {
      mismatch = true;
    }
  }

  if (!mismatch) return true;

  console.log("[Studio] Generation preflight: backend components differ from UI — syncing");
  if (typeof window.loadSelectedModelComponents !== "function") return true;
  const ok = await window.loadSelectedModelComponents("generation-preflight");
  return ok !== false;
}

// ═══════════════════════════════════════════
// PROMPT QOL — weight shortcuts, cleanup-on-generate, bracket balance
// ═══════════════════════════════════════════

// The prompt surfaces tag-complete covers: main, negative, ADetailer slot
// prompts, regional rows, plus anything attached at runtime (_tacAttached).
function _isPromptSurface(el) {
  if (!el || (el.tagName !== "TEXTAREA" && el.tagName !== "INPUT")) return false;
  if (el._tacAttached) return true;
  if (el.classList.contains("region-prompt")) return true;
  return ["paramPrompt", "paramNeg", "paramAD1Prompt", "paramAD2Prompt", "paramAD3Prompt"].includes(el.id);
}

// A1111-style attention weight editing. With a selection, wraps it as
// (selection:1.1); without, uses the attention-delimited token span under
// the caret; repeat presses step the existing weight; landing exactly on
// 1.0 unwraps. Caret/selection survive the edit so presses chain.
function _adjustPromptWeight(el, delta) {
  const text = el.value ?? "";
  let start = el.selectionStart ?? 0;
  let end = el.selectionEnd ?? 0;

  if (start === end) {
    // Caret inside an existing (content:weight) group → target its content
    const open = text.lastIndexOf("(", start - 1);
    if (open !== -1 && text.lastIndexOf(")", start - 1) < open) {
      const close = text.indexOf(")", start);
      const nextOpen = text.indexOf("(", start);
      if (close !== -1 && (nextOpen === -1 || nextOpen > close)) {
        const wm = text.slice(open + 1, close).match(/^(.*):(-?[0-9]*\.?[0-9]+)$/);
        if (wm && !wm[1].includes("(")) {
          start = open + 1;
          end = open + 1 + wm[1].length;
        }
      }
    }
    if (start === end) {
      // Token span under the caret, delimited by attention syntax
      const DELIM = "\n,()[]{}<>|:";
      while (start > 0 && !DELIM.includes(text[start - 1])) start--;
      while (end < text.length && !DELIM.includes(text[end])) end++;
      while (start < end && text[start] === " ") start++;
      while (end > start && text[end - 1] === " ") end--;
      if (start >= end) return false;
    }
  }

  // Already weighted? ("(" immediately before, ":w)" immediately after)
  let weight = null, repStart = start, repEnd = end;
  const wmAfter = text.slice(end).match(/^:(-?[0-9]*\.?[0-9]+)\)/);
  if (start > 0 && text[start - 1] === "(" && wmAfter) {
    weight = parseFloat(wmAfter[1]);
    repStart = start - 1;
    repEnd = end + wmAfter[0].length;
  }

  const content = text.slice(start, end);
  if (!content.trim()) return false;
  const newWeight = Math.round(((weight === null ? 1 : weight) + delta) * 100) / 100;
  let replacement, selFrom;
  if (weight !== null && Math.abs(newWeight - 1) < 1e-9) {
    replacement = content; // stepped back to 1.0 — unwrap
    selFrom = repStart;
  } else {
    replacement = `(${content}:${newWeight})`;
    selFrom = repStart + 1;
  }
  el.value = text.slice(0, repStart) + replacement + text.slice(repEnd);
  el.selectionStart = selFrom;
  el.selectionEnd = selFrom + content.length;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

// Payload-only prompt normalization. Wildcard calls (__name__, {a|b|c})
// are opaque tokens — text inside them stays byte-identical (empty {a||b}
// options are meaningful). Removes empty attention groups, collapses
// duplicate commas and space runs, trims stray edge commas. Attention
// weights are never touched beyond empty-group removal.
function _cleanupPromptText(text) {
  if (!text || typeof text !== "string") return text || "";
  const parts = text.split(/(__[A-Za-z0-9_./ \-]+?__|\{[^{}]*\})/g);
  for (let i = 0; i < parts.length; i += 2) { // even indices = plain text
    let seg = parts[i];
    // Empty attention groups, innermost-out: (), ( ), (:1.2), []
    for (let pass = 0; pass < 4; pass++) {
      const next = seg
        .replace(/\(\s*(?::-?[0-9.]*)?\s*\)/g, "")
        .replace(/\[\s*\]/g, "");
      if (next === seg) break;
      seg = next;
    }
    seg = seg
      .replace(/\s*,(?:\s*,)+/g, ",")  // duplicate commas
      .replace(/[ \t]{2,}/g, " ");     // runs of spaces (newlines kept)
    parts[i] = seg;
  }
  return parts.join("")
    .replace(/^[ \t]*(?:,[ \t]*)+/, "")   // stray leading commas
    .replace(/[ \t]*(?:,[ \t]*)+$/, "")   // stray trailing commas
    .trim();
}

// RG2. Regions on the request, and the method selector's rules. Attention
// Couple works on SD 1.5 and SDXL only (the server refuses it elsewhere), so
// it is greyed on other models and an owner's choice of it falls back to
// Automatic there rather than failing the job.
const RegionMethod = {
  COUPLE_ARCHES: ["sd15", "sdxl"],
  arch: "unknown",

  fromCheck(check) {
    this.arch = (check && check.arch) || "unknown";
    const select = document.getElementById("regionMethod");
    const couple = select?.querySelector('option[value="attention_couple"]');
    if (!couple) return;
    const ok = this.COUPLE_ARCHES.includes(this.arch);
    couple.disabled = !ok;
    if (!ok && select.value === "attention_couple") select.value = "auto";
  },

  // RL1. A region's LoRA list as tags, with nothing between or before them:
  // the engine deletes each tag where it stands, so the words left are the
  // region's own. `<lora:...>` in prompt text is the one way a LoRA reaches a
  // pass (`ad-lora-stack.js` says why), so a listed LoRA and a typed tag are
  // the same thing to the engine.
  loraTags(r) {
    return (Array.isArray(r?.loras) ? r.loras : [])
      .filter(l => l && l.name)
      .map(l => `<lora:${l.name}:${Number.isFinite(+l.weight) ? +l.weight : 1}>`)
      .join("");
  },

  // A region the engine repaints with its own LoRAs: listed, or typed.
  hasLora(r) {
    return !!this.loraTags(r) || /<(?:lora|lyco):[^<>]+>/i.test(String(r?.prompt || ""));
  },

  requestField(regionsJson) {
    if (!regionsJson) return {};
    let parsed;
    try { parsed = JSON.parse(_cleanRegionsJson(regionsJson)); } catch (_) { return {}; }
    // A region of LoRAs alone is sent too: it gets its LoRA pass and nothing else.
    const kept = (parsed?.regions || [])
      .filter(r => r && r.visible !== false
        && (String(r.prompt || "").trim() || this.loraTags(r)) && r.mask_b64);
    const regions = kept.map(r => ({
      name: String(r.name || ""),
      prompt: String(r.prompt || "") + this.loraTags(r),
      negative_prompt: String(r.negPrompt || ""),
      weight: Number.isFinite(+r.weight) ? +r.weight : 1.0,
      mask: { data_url: r.mask_b64 },
    }));
    if (!regions.length) return {};
    let method = document.getElementById("regionMethod")?.value || "auto";
    // RG3. Each region's own denoise, read by one-pass-per-region. RL1: and by
    // the LoRA pass of a region that has LoRAs, under every other method.
    kept.forEach((r, i) => {
      if (method !== "per_region" && !this.hasLora(r)) return;
      const value = +r.denoising;
      if (Number.isFinite(value)) regions[i].denoising_strength = Math.min(1, Math.max(0.05, value));
    });
    if (method === "attention_couple" && !this.COUPLE_ARCHES.includes(this.arch)) method = "auto";
    return { regions, ...(method !== "auto" ? { region_method: method } : {}) };
  },
};
window.RegionMethod = RegionMethod;

// Regional prompts live inside the serialized regions JSON, not in DOM
// inputs — clean the copies there the same way.
function _cleanRegionsJson(regionsJson) {
  if (!regionsJson || (State.promptCleanup ?? true) === false) return regionsJson;
  try {
    const rj = JSON.parse(regionsJson);
    if (!rj || !Array.isArray(rj.regions)) return regionsJson;
    for (const r of rj.regions) {
      r.prompt = _cleanupPromptText(r.prompt || "");
      r.negPrompt = _cleanupPromptText(r.negPrompt || "");
    }
    return JSON.stringify(rj);
  } catch (_) {
    return regionsJson;
  }
}

// Bracket-balance indicator: informational only — per-pair counts of
// unescaped ()[]{} (\( is a literal in attention syntax).
function _bracketIssues(text) {
  const t = String(text || "").replace(/\\[()\[\]{}]/g, "");
  const c = { "( )": 0, "[ ]": 0, "{ }": 0 };
  for (const ch of t) {
    if (ch === "(") c["( )"]++; else if (ch === ")") c["( )"]--;
    else if (ch === "[") c["[ ]"]++; else if (ch === "]") c["[ ]"]--;
    else if (ch === "{") c["{ }"]++; else if (ch === "}") c["{ }"]--;
  }
  return Object.keys(c).filter(k => c[k] !== 0);
}

function _attachBracketIndicator(el, host) {
  if (!el || !host || el._bracketBalAttached) return;
  el._bracketBalAttached = true;
  host.classList.add("bracket-host");
  const glyph = document.createElement("span");
  glyph.className = "bracket-balance";
  glyph.textContent = "⚠";
  glyph.style.display = "none";
  host.appendChild(glyph);
  const update = () => {
    const issues = _bracketIssues(el.value);
    if (issues.length) {
      glyph.title = _i18n("prompt.bracketUnbalanced", "Unbalanced brackets: {pairs}", { pairs: issues.join("  ") });
      glyph.style.display = "";
    } else {
      glyph.style.display = "none";
    }
  };
  el.addEventListener("input", update);
  update();
}

// Shared surface for modules that build prompt boxes dynamically
// (canvas-ui.js regional rows)
window.StudioPromptQoL = {
  bracketIssues: _bracketIssues,
  attachBracketIndicator: _attachBracketIndicator,
  cleanup: _cleanupPromptText,
};

// Seed actually submitted to a lifecycle host. -1 is the UI's "surprise me",
// and the legacy Forge transport resolves it server-side -- but the Studio
// backend refuses a negative seed on purpose (GENERATION_SEED_NOT_FIXED in
// forge_headless/studio_generation.py): it will not substitute one silently,
// because the seed reported on the result has to be the seed that produced
// it. Left alone, every Generate click on a lifecycle host failed.
//
// So "random" is resolved HERE, into a concrete value that travels with the
// request. The owner still gets a random image, and the seed reported back
// is the one that made it. The backend invariant is untouched.
//
// There is no CEILING here, and there used not to be a good reason for the one
// that was: a seed above 4294967295 fell through to the random branch below,
// so the owner got a different image and was told nothing -- the precise thing
// the paragraph above says Studio must not do. Nothing in the core wants 32
// bits: the seed control is a bare `gr.Number` with no bounds
// (`modules/processing_scripts/seed.py:31`), `torch.manual_seed` takes 64,
// and Philox narrows with `uint32(key)` (`modules/rng_philox.py:101`), which
// WRAPS and stays reproducible from the typed value.
// One seed FIELD, read honestly. `-1` means "surprise me" and anything else
// the owner typed is theirs -- including 0, which every `|| -1` in this file
// used to silently convert into a random subseed.
function _seedFieldValue(elementId) {
  const raw = parseInt(document.getElementById(elementId)?.value, 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : -1;
}

// Clip Skip, or null when it is the engine's own default.
//
// Null rather than 2 so the field is OMITTED at the default, which keeps this
// additive: an owner who never touches the control sends exactly what they sent
// before it existed. Out-of-range values are clamped rather than refused --
// admission would reject them and cost the owner the image, and the control's
// own data-min/data-max already say 1 and 12.
function _clipSkipValue() {
  const raw = parseInt(document.getElementById("paramClipSkip")?.value, 10);
  if (!Number.isFinite(raw)) return null;
  const clamped = Math.max(1, Math.min(12, raw));
  return clamped === 2 ? null : clamped;
}

// BM1. Settings > Generation > Generate mode. "queue" -- one picture per job,
// the default and what Studio has done since AR5.1 -- or "batch": Batch count
// x Batch size pictures in one job (Evidence/source-review/BM1-batch-mode.md).
function _generationMode() {
  return window.Prefs?.get("generation_mode", "queue") === "batch" ? "batch" : "queue";
}

// One control's whole number inside its own data-min/data-max, or 1.
function _batchControlValue(id) {
  const el = document.getElementById(id);
  const raw = parseInt(el?.value, 10);
  const max = parseInt(el?.dataset?.max, 10) || 1;
  return Number.isFinite(raw) ? Math.max(1, Math.min(max, raw)) : 1;
}

// How many pictures Generate will make: 1 in Queue mode, whatever the two
// controls say.
function _batchPictures() {
  if (_generationMode() !== "batch") return 1;
  return _batchControlValue("paramBatch") * _batchControlValue("paramBatchSize");
}

// The request's `batch` group, or null. Null in Queue mode and for a batch of
// one, so either sends exactly what Studio sent before Batch mode existed.
function _batchGroup() {
  if (_batchPictures() < 2) return null;
  return { count: _batchControlValue("paramBatch"), size: _batchControlValue("paramBatchSize") };
}

// Show the two controls only in Batch mode; Queue mode has no use for them.
function _applyGenerationMode() {
  const controls = document.getElementById("batchControls");
  if (controls) controls.hidden = _generationMode() !== "batch";
  if (typeof _schedulePanelBadgeRefresh === "function") _schedulePanelBadgeRefresh();
}

function _resolveSubmittedSeed() {
  const raw = parseInt(document.getElementById("paramSeed")?.value, 10);
  if (Number.isFinite(raw) && raw >= 0) return raw;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0];
}

// Populated from the engine's own registries. A control offering a value the
// engine will not dispatch is worse than a missing one -- it tells the owner
// their choice was honoured.
//
// Whether the last read returned REAL engine lists. False on a cold server:
// `/api/registries` answers empty by design, because `neo_registries` refuses
// to stand Neo up merely to fill a menu. See `_refreshRegistries` below for
// why that makes a single read insufficient.
let _registriesLive = false;
async function _loadRegistries() {
  let document_ = null;
  try {
    const response = await fetch(API.base + "/api/registries");
    if (response.ok) document_ = await response.json();
  } catch (_) { /* a host without an engine simply has no list */ }
  _registriesLive = !!(
    document_ && document_.available && (document_.samplers || []).length
      && document_.upscaler_scan_complete === true
  );
  // `populateDropdowns` states the rule this honours, in its own words:
  //
  //   Defaults / session-restore stashes the intended value in
  //   `dataset.pendingValue` when the dropdown's options haven't been
  //   populated yet. We honor that BEFORE the live `.value` when
  //   re-populating, otherwise the rebuilt `<option selected>` for the HTML
  //   default wins and the user's saved choice is silently discarded.
  //
  // It uses `_pickPrev` for the model, VAE, text encoder and hires checkpoint,
  // each of which deletes the stash after consuming it. `_pickPrev` is nested
  // inside `populateDropdowns` and out of scope here, so the sampler, the
  // scheduler and the hires upscaler were exempt from a rule the file states
  // as general.
  //
  // THIS IS NOT THE FIX FOR AR8.10. That record describes a saved sampler
  // reverting to the HTML default across a reload, and it does not reproduce
  // at this revision -- measured in a live page, "DPM++ SDE" and "Exponential"
  // saved as defaults and shown correctly for twelve seconds after a reload.
  // The same measurement found the stash STILL UNCONSUMED, which is the loaded
  // half: the value survives only because nothing repopulates these selects
  // after the restore. Anything that ever does would take it, exactly as
  // AR8.10 saw. So the stash is emptied where it should always have been.
  const _pendingOr = (select) => {
    const stashed = select.dataset.pendingValue;
    if (!stashed) return select.value;
    delete select.dataset.pendingValue;
    return stashed;
  };
  const fill = (id, values) => {
    const select = document.getElementById(id);
    if (!select) return;
    const previous = _pendingOr(select);
    select.textContent = "";
    if (!values || !values.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "Engine default";
      select.appendChild(option);
      select.disabled = true;
      return;
    }
    select.disabled = false;
    values.forEach((name) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;      // textContent: a registry name is data
      select.appendChild(option);
    });
    if (previous && values.indexOf(previous) >= 0) select.value = previous;
  };
  fill("paramSampler", document_ && document_.samplers);
  fill("paramScheduler", document_ && document_.schedulers);

  // The Hires upscaler, from the same source and for the same reason.
  // index.html shipped "Latent" and "R-ESRGAN 4x+" as literal <option> text.
  // This install has SIX real latent modes and offered one of them, and it
  // could dispatch zero image upscalers while naming one -- the P0.6 sampler
  // defect exactly, one panel over.
  //
  // Grouped rather than concatenated, because the two kinds take different
  // code paths at dispatch: a latent mode resizes the latent in place, an
  // image upscaler decodes, upscales pixels and re-encodes. A flat list would
  // hide the distinction that decides which one runs.
  const hrSelect = document.getElementById("paramHrUpscaler");
  if (hrSelect) {
    const latent = (document_ && document_.latent_upscalers) || [];
    const image = (document_ && document_.image_upscalers) || [];
    const previous = _pendingOr(hrSelect);
    hrSelect.textContent = "";
    if (!latent.length && !image.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "Engine default";
      hrSelect.appendChild(option);
      hrSelect.disabled = true;
    } else {
      hrSelect.disabled = false;
      [["Latent", latent], ["Image", image]].forEach(([label, names]) => {
        if (!names.length) return;
        const group = document.createElement("optgroup");
        group.label = label;
        names.forEach((name) => {
          const option = document.createElement("option");
          option.value = name;
          option.textContent = name;   // textContent: a registry name is data
          group.appendChild(option);
        });
        hrSelect.appendChild(group);
      });
      if (previous && latent.concat(image).indexOf(previous) >= 0) {
        hrSelect.value = previous;
      }
    }
  }

  // The standalone Upscale panel, from the same registry -- image upscalers
  // ONLY, and ungrouped because there is only one kind to offer. That panel
  // runs on a finished image: there is no latent left to resize, so a latent
  // mode there would be a control that cannot do the thing its name says.
  //
  // It was the last filler still reading /studio/upscalers, and it pre-selected
  // "R-ESRGAN 4x+" -- a name this install does not have.
  fill("paramUpscaleModel", document_ && document_.image_upscalers);
  return _registriesLive;
}

// A control whose source of truth arrives LATE is a control that lies until it
// is read again.
//
// The read above used to run exactly once, at DOMContentLoaded. On a cold
// server `/api/registries` is empty by design, so every registry-backed menu
// filled with the disabled "Engine default" placeholder -- and nothing ever
// asked a second time. The first generation stands Neo up and makes all four
// lists real; the page went on showing the placeholder until a manual reload.
// The owner picked an upscaler from a menu that had never been offered one,
// silently got the latent default, and believed otherwise. Sampler and
// scheduler carried the identical flaw and were already shipping it.
//
// So the rule, stated generally rather than patched per control:
//
//     the source of truth changed -> the owner-facing catalogue re-reads
//
// `studio-model-controls.js` already polls the model lifecycle and announces
// every state/loads transition on `studio:model-state-changed`. A load is
// precisely what makes the registries real, so that event is the trigger.
//
// Refreshing STOPS once the lists are live AND the image-upscaler scan has
// completed. Samplers can become available before that scan succeeds; treating
// their presence as completion would defeat the backend's retry-on-failure
// latch and leave image upscalers empty until restart. Once complete, samplers,
// schedulers and latent modes cannot change again inside one process, and
// rebuilding a <select> underneath an owner who has it open would be its own
// small defect. One `busy` -> `ready` transition per job would otherwise do
// exactly that, forever.
let _registriesInFlight = null;
function _refreshRegistries() {
  if (_registriesLive) return Promise.resolve(true);
  if (_registriesInFlight) return _registriesInFlight;
  _registriesInFlight = _loadRegistries().then(
    (live) => { _registriesInFlight = null; return live; },
    (error) => { _registriesInFlight = null; throw error; },
  );
  return _registriesInFlight;
}

// Frozen, like `StudioModelControls` and `StudioDirPicker`: the transport for
// a truthful menu is not something another script should be able to rebind.
window.StudioRegistries = Object.freeze({
  live: () => _registriesLive,
  refresh: _refreshRegistries,
});

document.addEventListener("studio:model-state-changed", () => {
  _refreshRegistries();
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", _loadRegistries);
} else {
  _loadRegistries();
}

/**
 * Read the Canvas once, and say what kind of job this is.
 *
 * Returns `{canvasB64, maskB64, regionsJson, isTxt2img, operation}`. The
 * operation is DERIVED here and named explicitly, rather than inferred later
 * from whether a source happens to be present:
 *
 *     blank Canvas, no mask   -> txt2img
 *     content, no mask        -> img2img
 *     content plus a mask     -> inpaint
 *
 * `isCanvasBlank()` owns the blank test. Comparing pixels to white here would
 * reintroduce the transparent-versus-white quirk the engine already settles,
 * and a document that is transparent rather than white is blank to an owner
 * and non-blank to a naive comparison.
 */
/**
 * The aspect randomizer's state, or null when every mode is off.
 *
 * Null rather than a group of falses: absent means absent everywhere else in
 * this request, and a disabled randomizer must leave a fixed-size job exactly
 * as it was before WP1.5 -- including when pools are still selected in the
 * page from an earlier session.
 */
function _aspectGroup() {
  const on = (id) => !!document.getElementById(id)?.checked;
  const randomize_base = on("arRandBase");
  const randomize_ratio = on("arRandRatio");
  const randomize_orientation = on("arRandOrientation");
  if (!randomize_base && !randomize_ratio && !randomize_orientation) return null;
  const pool = (id) => {
    try {
      const parsed = JSON.parse(document.getElementById(id)?.value || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  };
  return {
    randomize_base, randomize_ratio, randomize_orientation,
    base_pool: pool("arBasePoolData"),
    ratio_pool: pool("arRatioPoolData"),
  };
}

function _collectCanvasSource(w, h) {
  if (!window.StudioCore) {
    console.log("[Studio] No engine — using blank white canvas");
    const tmp = document.createElement("canvas");
    tmp.width = w; tmp.height = h;
    const ctx = tmp.getContext("2d", { colorSpace: "srgb" });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    return {
      canvasB64: tmp.toDataURL("image/png"),
      maskB64: "",
      mask: "",
      regionsJson: "",
      isTxt2img: true,
      operation: "txt2img",
    };
  }

  const eng = window.StudioCore;
  console.log("[Studio] Engine found. S.W=%d S.H=%d, layers=%d, gen dims=%dx%d",
    eng.state.W, eng.state.H, eng.state.layers.length, w, h);
  if (eng.state.W !== w || eng.state.H !== h) {
    eng.resizeCanvas(w, h);
  }
  const canvasB64 = eng.exportCanvas();
  // S1: with Soft Inpainting on, a named mask is sent as its grey.
  const softOn = !!document.getElementById("checkSoftInpaint")?.classList.contains("checked");
  const maskB64 = (eng.state._userMaskMode) ? eng.exportMask({ soft: softOn }) : "";
  // ST2. Regions made by Stage follow their figures: re-drawn from the scene
  // as it is now, at this document size, before they are sent.
  try { window.StudioStage?.refreshLinkedRegions?.(); } catch (e) { console.warn("[Studio] Stage regions:", e); }
  const regionsJson = eng.serializeRegions();
  // `exportMask()` returns the STRING "null" when mask mode is on but nothing
  // has been painted (canvas-core.js:3250). That string is truthy, so
  // testing `maskB64` alone calls an unpainted document an inpaint job, sends
  // `mask: "null"`, and admission refuses it -- correctly, and with a message
  // about inline image data that tells the owner nothing about the real cause.
  //
  // Normalised HERE so no consumer has to know the sentinel exists. `maskB64`
  // itself is left alone: the legacy transport below sends it verbatim as
  // `mask_b64` and has always been given the sentinel.
  const maskPainted = !!maskB64 && maskB64 !== "null";
  const mask = maskPainted ? maskB64 : "";
  // A BLANK CANVAS ROUTES TO TXT2IMG -- unless a mask was painted.
  //
  // The blank test itself matches the Extension exactly: it treats every
  // channel >= 249 as blank, and `studio_generation.py:2660` uses
  // `px.min() > 248`, which is the same predicate.
  //
  // The GUARD did not. The Extension only auto-routes when there is no mask
  // and no region data (:2657, `not _has_mask_data and not
  // _has_region_data_early`); Studio let the blank test win outright. So a
  // near-white canvas with a painted mask was sent as `txt2img` and the mask
  // was dropped on the floor -- admission never saw it, the job ran, an image
  // came back, and the owner's painted region meant nothing. That is the
  // silent-drop defect this program exists to remove, and it survived because
  // both halves were individually correct.
  //
  // The region half of the Extension's guard is deliberately NOT copied:
  // regions never reach the request, so a term reading `regionsJson` here
  // would be dead code today. Recorded against WP10 instead.
  const isTxt2img = eng.isCanvasBlank() && !maskPainted;
  const operation = isTxt2img ? "txt2img" : (maskPainted ? "inpaint" : "img2img");
  console.log("[Studio] exportCanvas length=%d, mask=%s, regions=%s, operation=%s",
    canvasB64?.length || 0, maskB64?.substring(0, 30) || "null",
    regionsJson || "empty", operation);
  // WHICH document and WHICH revision these pixels came from. Captured with
  // them, in the same call, so the pair cannot describe two different states.
  // Not named `document`: a local of that name shadows the page's for the
  // WHOLE function, so the Soft Inpainting read above threw before it.
  const identity = eng.documentIdentity ? eng.documentIdentity() : null;
  return { canvasB64, maskB64, mask, regionsJson, isTxt2img, operation, document: identity };
}

async function doGenerate(overrides = {}) {
  // BM1. A click passes its MouseEvent here (`genBtn` binds doGenerate
  // directly); it is not overrides, which only the Upscale panel sends.
  if (!overrides || typeof Event !== "undefined" && overrides instanceof Event) overrides = {};
  // LV2 (owner, 2026-10-20): pressing Generate turns Live off. A frame already
  // running finishes and is not followed by another; this job queues behind it.
  if (window.Live && Live.active) await Live.stop();
  // ON3: the reason Generate cannot run, before anything is submitted.
  const _blocked = _generateBlocker();
  if (_blocked) {
    showToast(_blocked.text, "error");
    if (_blocked.focus) {
      const target = document.getElementById(_blocked.focus);
      target?.scrollIntoView?.({ block: "center" });
      target?.focus?.();
    }
    return;
  }
  // `overrides` exists for ONE caller: the standalone Upscale panel, which has
  // its own Steps and Denoise controls and must not silently inherit the
  // generation panel's. Everything else -- the model selection, the prompt,
  // the sampler, the Canvas source, the output group, the queue, cancellation,
  // progress, the result save, the Gallery notification and the metadata --
  // is the SAME path, which is the whole point of routing NG-4 through here
  // instead of building a second pipeline beside it.
  // Internal-alpha lifecycle hosts submit through the coordinator API: one
  // 202-accepted POST per click, the public job id rendered by the Model
  // panel from QUEUED through its terminal state, queued Cancel and result
  // handles included. The legacy blocking transport below remains only for
  // hosts without a model lifecycle, and an error on a lifecycle host
  // surfaces as an error -- it never falls back.
  //
  // WP1. ONE collection, before the transport is chosen.
  //
  // This used to live inside the legacy branch, thousands of characters past
  // the lifecycle branch's `return` -- so on every lifecycle host the Canvas
  // was never read and the shipping Generate button could not submit an image
  // operation at all. The lower contract had carried `Operation`, `InputAsset`
  // and an img2img processing branch since Gate 2A, and thirty green tests
  // proved them against a function no admitted request could reach.
  //
  // Transports may SUBMIT this or normalise it. Neither may collect its own,
  // because two collectors is how a field comes to exist on one path only --
  // which this project has recorded five times.
  const _source = _collectCanvasSource(
    parseInt(document.getElementById("paramWidth")?.value) || 768,
    parseInt(document.getElementById("paramHeight")?.value) || 768,
  );
  // CT9: an armed Outpaint generates its strip plus picture context at the
  // model's own size, not at the enlarged canvas's (`outpaintJob`). SD 1.5's
  // own size is 512 x 512; the rest are ~1 MP.
  const _outpaint = (_source.operation === "inpaint" && window.StudioCore?.outpaintJob)
    ? window.StudioCore.outpaintJob(State._currentModelArch === "sd15" ? 512 * 512 : 1024 * 1024)
    : null;

  const lifecycle = window.StudioModelControls;
  // The Hires group in Studio's own vocabulary, or null when the owner did
  // not ask for a second pass. Null rather than `{enabled:false}` so the
  // request carries no `hires` key at all -- the server then sets no hr_*
  // field, which is what makes "off" byte-identical to "absent".
  //
  // `cfg` 0 means "inherit the base CFG", following Neo's own convention for
  // the sibling field (`hr_second_pass_steps or steps`). The control ships 0,
  // so an owner who never touches it gets the base value rather than a number
  // Studio invented.
  // The ADetailer panel, as ONE nested group, sent only when the owner
  // switched it on -- the same shape and the same rule as the Hires group.
  //
  // These three slots have rendered since the panel was inherited and reached
  // NOTHING: the payload built below never mentioned them, so an owner could
  // enable face detailing, choose a detector and a denoise, press Generate,
  // and receive a base image with no indication anything had been ignored.
  //
  // Only ENABLED slots travel, and the server drops them again if none is on:
  // "Auto Detail enabled with no enabled slot" is off, not a pass that runs
  // and details nothing.
  // PROMPT PREPARATION, defined above every helper that uses it AND above
  // the lifecycle branch, so one definition serves both paths and reading
  // order matches dependency order.
  //
  // Both of these used to live below the lifecycle `return`, in the legacy
  // collector, which is to say nowhere:
  //
  //   * `LoraStack.compilePrompt` appends the stack's `<lora:name:weight>`
  //     tags and each LoRA's trigger words. Every LoRA an owner added,
  //     weighted and enabled was compiled into a prompt that was never sent.
  //     The stack is a headline feature and it reached the engine on no
  //     install.
  //   * `_clean` is the "Tidy prompt on generate" toggle (index.html:1541),
  //     which promises to collapse "duplicate commas, extra spaces, and empty
  //     attention groups in the copy sent to generation". It did none of that.
  //
  // `compilePrompt` returns its input unchanged when there is nothing to add,
  // and `_clean` is a no-op when the toggle is off, so an owner with no stack
  // and the toggle off sends exactly what they typed.
  const _clean = (s) => (State.promptCleanup ?? true) ? _cleanupPromptText(s) : s;
  // A braced body on purpose. The parity ledger extracts a submission helper
  // by balancing its braces, so an expression-bodied arrow is invisible to it
  // and `paramPrompt` gets reported as "not part of the generation request".
  const _preparedPrompt = () => {
    const typed = document.getElementById("paramPrompt")?.value || "";
    return _clean(window.LoraStack?.compilePrompt
      ? window.LoraStack.compilePrompt(typed)
      : typed);
  };

  // One Auto Detail slot's prompt, with its own LoRA stack appended.
  // Mirrors `_preparedPrompt` for the base prompt.
  const _adPromptWithLoras = (n) => {
    const typed = document.getElementById(`paramAD${n}Prompt`)?.value || "";
    const suffix = window.ADLoRAStack?.compileSuffix?.(n) || "";
    if (!suffix) return typed;
    // An empty prompt with LoRAs keeps the main prompt through ADetailer's
    // [PROMPT] placeholder, as the Extension did (`studio_generation.py`
    // `_append_prompt_suffix("[PROMPT]", sfx)`); sending the suffix alone
    // detailed the region from the LoRA tag only.
    return typed.trim() ? `${typed.trim()}, ${suffix}` : `[PROMPT], ${suffix}`;
  };

  // Word Detail: a slot's words, from its Words field (comma separated).
  const _adWords = (n) => (document.getElementById(`paramAD${n}Words`)?.value || "")
    .split(",").map(w => w.trim()).filter(Boolean).slice(0, 8);

  const _autoDetailGroup = (force = false) => {
    // `force` is for the Upscale panel, whose own "Auto Detail" checkbox is
    // the toggle the owner actually pressed. The slots themselves are the same
    // DOM elements, so nothing is duplicated -- only the master gate differs.
    if (!force
        && !document.getElementById("checkAD")?.classList.contains("checked")) {
      return null;
    }
    const slots = [1, 2, 3]
      .filter((n) => document.getElementById(`checkAD${n}`)?.classList.contains("checked"))
      .map((n) => ({
        enabled: true,
        // A catalogue NAME, straight from the dropdown. The server turns an
        // admitted name into a path and refuses one it did not offer.
        // "Words…" sends the slot's words instead, and no detector.
        ...(document.getElementById(`paramAD${n}Model`)?.value === AD_WORDS
          ? { detector: "", words: _adWords(n) }
          : { detector: document.getElementById(`paramAD${n}Model`)?.value || "" }),
        confidence: _num(`paramAD${n}Conf`, 0.3),
        denoising_strength: _num(`paramAD${n}Denoise`, 0.3),
        mask_blur: parseInt(document.getElementById(`paramAD${n}Blur`)?.value, 10) || 0,
        // The slot's LoRAs, compiled into its prompt -- which is how LoRAs
        // reach the engine at all: `<lora:name:weight>` is parsed out of the
        // prompt text by Neo's extra-networks handling, and there is no
        // separate transport.
        //
        // `ad-lora-stack.js` was written against a structured `loras` field
        // that does not exist: no `loras` in presentation.py, contracts.py or
        // auto_detail.py, and the only sends were below the lifecycle
        // `return` and to `/studio/upscale_and_refine`, which reads neither
        // that field nor the ad_slots that carried it. So the stack was dead
        // twice over, and its own comment claimed "the backend performs its
        // own validated compilation".
        //
        // NG-4 removed the second of those sends outright: the Upscale panel
        // now routes Auto Detail through THIS collector, so the slot LoRAs it
        // used to describe are the ones compiled here.
        //
        // Compiled here instead, exactly as the main stack now is.
        prompt: _clean(_adPromptWithLoras(n)),
      }));
    return slots.length ? { enabled: true, slots } : null;
  };

  // The Extra panel's four variation controls, as ONE group, or null.
  //
  // They existed and reached nothing: the lifecycle payload carried no
  // variation of any kind while the legacy payload below read all four. Same
  // shape as _hiresGroup -- null when the owner did not open the panel, so the
  // server sets no subseed at all and the image is byte-identical to one made
  // before this group existed.
  //
  // Sent only when #checkExtra is on AND the strength is above zero. Neo
  // records no variation when `subseed_strength == 0` (modules/processing.py
  // gates "Variation seed" on exactly that), so a subseed with no strength is a
  // value the engine discards -- sending it would put a field in the job record
  // that changed nothing.
  const _variationGroup = () => {
    if (!document.getElementById("checkExtra")?.checked) return null;
    const strength = _num("paramVarStrengthVal", 0);
    const w = parseInt(document.getElementById("paramResizeSeedW")?.value) || 0;
    const h = parseInt(document.getElementById("paramResizeSeedH")?.value) || 0;
    // Resize-from needs BOTH dimensions; Neo ignores the pair unless each is
    // > 0. Half a pair is the owner asking for something that cannot happen.
    const resizing = w > 0 && h > 0;
    if (strength <= 0 && !resizing) return null;
    return {
      // `|| -1` here turned a typed 0 -- a legal seed, and falsy -- into
      // "random subseed". The base seed nine lines up already used the right
      // shape; the two seed fields disagreed inside one file. Third instance
      // of this defect in this project, after `_num`'s or/?? and
      // `int(quality or 92)`.
      subseed: _seedFieldValue("paramVarSeed"),
      subseed_strength: strength,
      seed_resize_from_w: resizing ? w : 0,
      seed_resize_from_h: resizing ? h : 0,
    };
  };

  // Soft Inpainting. Absent means absent, exactly as `hires` above: with no
  // group the server sets nothing and the engine keeps its own edge
  // behaviour, so an inpaint job made before WP1.6 is unchanged.
  //
  // These seven controls existed on the page from the beginning and only the
  // LEGACY collector ever read them. Switching the box on changed nothing,
  // which is why inpaint seams came back with a visible 8px staircase -- the
  // engine rounds the latent mask unless this feature clears the flag.
  //
  // The defaults below are the ENGINE'S OWN (soft_inpainting.py:449,
  // `SoftInpaintingSettings(1, 0.5, 4, 0, 0.5, 2)`), which is also what these
  // sliders have always displayed. Nothing here was chosen by Studio.
  const _softInpaintGroup = () => {
    if (!document.getElementById("checkSoftInpaint")?.classList.contains("checked")) {
      return null;
    }
    return {
      schedule_bias:       _num("paramSoftBias", 1.0),
      preservation:        _num("paramSoftPreserve", 0.5),
      transition_contrast: _num("paramSoftContrast", 4.0),
      mask_influence:      _num("paramSoftMaskInf", 0.0),
      diff_threshold:      _num("paramSoftDiffThresh", 0.5),
      diff_contrast:       _num("paramSoftDiffContrast", 2.0),
    };
  };

  // The output format group, or null for "as it has always been written".
  //
  // Null for PNG on purpose. PNG is the contract's default and the writer's
  // behaviour before this field existed, so omitting the group keeps a default
  // install byte-identical -- the same rule `hires`, `auto_detail` and
  // `variation` each follow.
  //
  // Quality is read PER FORMAT: the panel keeps a JPEG quality and a WebP
  // quality separately, and sending the wrong one would re-encode at a number
  // the owner never chose for that format.
  const _outputGroup = () => {
    const format = (document.getElementById("settingSaveFormat")?.value || "png")
      .trim().toLowerCase();
    // Read from the DOM, not from State, for the same reason format is: this
    // runs at submit time and the toggle is the thing the owner just touched.
    const embedMetadata = document.getElementById("toggleMetadata")
      ?.classList.contains("on") ?? true;
    // Null only when EVERY field is at its default. PNG alone is no longer
    // enough: metadata is on by default, so the server's default already
    // matches an owner who left the toggle lit, and the group has to travel
    // the moment the toggle is dark.
    // P11. The legacy "generation" watermark mode stamps the written file;
    // the default "export" mode leaves generated files clean.
    const watermark = (State.watermarkEnable && State.watermarkName
      && (State.watermarkApplyMode || "export") === "generation") ? {
        name: State.watermarkName,
        position: State.watermarkPosition || "bottom-right",
        opacity: State.watermarkOpacity ?? 1.0,
        scale: State.watermarkScale ?? 0.15,
        margin: (State.watermarkMargin ?? 16) | 0,
        rotation: State.watermarkRotation ?? 0,
      } : null;
    // OF1. WHERE it is written -- Settings > Save folder and Save tree, plus
    // the Upscale panel's refine leg. These sat in the legacy collector below
    // the `return`, so the owner's folder reached nothing. Only the fields
    // that differ from the default travel, so a default install still sends
    // no group at all.
    const location = _saveLocationFields(overrides.outputPurpose);
    if (!location
        && format !== "jpeg" && format !== "webp" && embedMetadata && !watermark) return null;
    const group = { format, ...(location || {}) };
    // Sent only when it is FALSE. True is the server default, so sending it
    // would put a field on every request that says exactly nothing.
    if (!embedMetadata) group.embed_metadata = false;
    if (watermark) group.watermark = watermark;
    const lossless = format === "webp"
      && !!document.getElementById("toggleWebpLossless")?.classList.contains("on");
    if (lossless) {
      group.lossless = true;   // WebP quality is ignored when lossless is set
    } else {
      const quality = getOutputQualityForFormat(format);
      if (Number.isFinite(quality)) {
        group.quality = Math.max(1, Math.min(100, quality | 0));
      }
    }
    return group;
  };

  const _hiresGroup = () => {
    if (!document.getElementById("checkHires")?.classList.contains("checked")) {
      return null;
    }
    return {
      enabled: true,
      scale: _num("paramHrScale", 2.0),
      upscaler: document.getElementById("paramHrUpscaler")?.value || "",
      second_pass_steps:
        parseInt(document.getElementById("paramHrSteps")?.value) || 0,
      denoising_strength: _num("paramHrDenoise", 0.3),
      cfg: _num("paramHrCFG", 0),
      // MH1. Absent for "Same as base", which is every job before this.
      ...(HiresModel.selection() ? { model: HiresModel.selection() } : {}),
    };
  };

  if (lifecycle && lifecycle.lifecycleAvailable()) {
    // The job NAMES the model it wants, rather than inheriting whatever is
    // resident. That is what makes Generate legal with nothing loaded: the
    // server reconciles this selection before the job leases a session, so
    // there is no Load step and still no way to run on a model nobody chose.
    const modelSelection = _jobModelSelection();

    // The canonical body: model IDENTITY beside the request, never inside it.
    // `model_selection` is a SIBLING of `generation`, which is the shape the
    // book specifies and the shape the server normalises everything else to.
    const jobParams = {
      // EMPTY, deliberately. The canonical body carries identity in
      // `model_selection`, and `model` may be "" whenever it is present --
      // requiring both was itself a defect, fixed in P0.2.
      //
      // This sent `lifecycle.loadedModelId()`, which returns
      // `state.model.profile_id` -- a profile FINGERPRINT like
      // "e1fd6bc2d2eb935e", not a model id at all. `_validate_request`
      // checks that field against real catalogue ids, so it only ever
      // passed because the selection resolver overwrote `model_id` first.
      //
      // On a model SWITCH it does not: the owner picks a different
      // checkpoint, the fingerprint still names the OLD resident profile,
      // resolution does not replace it, and the job is refused with
      // "Select an available Studio model." Observed live -- a switch failed
      // and so did the NEXT job, on a selection that had worked seconds
      // earlier, and only the third recovered.
      model: "",
      model_selection: modelSelection,
      generation: {
        // The owner's actual choice. Until P0.6 these controls were literal
        // <option> text in index.html that reached nothing: every image came
        // out of the engine default while the page reported otherwise.
        sampler: document.getElementById("paramSampler")?.value || "",
        scheduler: document.getElementById("paramScheduler")?.value || "",
        // The Live Preview toggle, carried on the REQUEST. It was previously
        // announced only over the progress socket, as a `preview_config`
        // message the standalone server does not read -- so on a lifecycle
        // host the setting reached nothing and the backend pinned the flag
        // off regardless. The socket message stays for legacy Forge hosts.
        preview_enabled: !!State.livePreview,
        // The Hires group, sent ONLY when the owner switched it on. Absent is
        // not the same as disabled: absent means the server sets no hr_* field
        // at all, so the base pass is byte-identical to a pre-P0.7 one.
        // An outpaint job sends none: it is already generated at the model's
        // own size and pasted back at the picture's (CT9).
        ...(!_outpaint && _hiresGroup() ? { hires: _hiresGroup() } : {}),
        ...(Refiner.group() ? { refiner: Refiner.group() } : {}),
        // Auto Detail, the same way and for the same reason: absent is not
        // disabled. With no `auto_detail` key the server sets no slot at all
        // and the result is byte-identical to a pre-P0.8 one.
        ...(_autoDetailGroup(overrides.forceAutoDetail)
          ? { auto_detail: _autoDetailGroup(overrides.forceAutoDetail) } : {}),
        // Variation seed, the same way and for the same reason.
        ...(_variationGroup() ? { variation: _variationGroup() } : {}),
        // AR4.9. How the finished picture is written. Sent from INSIDE this
        // branch, which is the whole point: the legacy path has carried
        // `save_format` since Studio shipped, below the `return`, so an owner
        // who chose JPEG got a PNG and was told otherwise.
        //
        // Absent when the choice is PNG, so a default install sends no group
        // and the file is written byte-identically to before this existed.
        ...(_outputGroup() ? { output: _outputGroup() } : {}),
        positive_prompt: _preparedPrompt(),
        negative_prompt: _clean(
          document.getElementById("paramNeg")?.value || ""),
        seed: _resolveSubmittedSeed(),
        steps: overrides.steps
          ?? (parseInt(document.getElementById("paramSteps")?.value) || 30),
        cfg_scale: _num("paramCFG", 5.0),
        // Clip Skip, sent only when the control says something other than the
        // engine's own default. Absent means absent all the way down: the
        // request names no Clip Skip, the option scope sets nothing, and the
        // job is byte-identical to one made before this control existed.
        //
        // Read from the DOM at submit time like every other field here, and
        // clamped to the engine's 1..12 rather than trusted, because a scrub
        // control writes whatever it was dragged to.
        ...(_clipSkipValue() !== null ? { clip_skip: _clipSkipValue() } : {}),
        // Anima's emphasis mode (EM1). Absent unless a reused picture named
        // "neo": the server applies the owner's default ("studio") on Anima
        // and ignores the field on every other model.
        ...AnimaEmphasis.requestField(),
        // KR1. Klein reference images, only while the slot is showing and
        // holds any. Absent otherwise, so every other job is unchanged.
        ...KleinReferences.requestField(),
        // CN1. ControlNet units, only on a model that takes them and with
        // the panel and the unit on. Absent otherwise.
        ...ControlNetPanel.requestField(),
        // RG2. The painted regions with a prompt, and the method. Absent
        // otherwise, so a job without regions is unchanged.
        ...RegionMethod.requestField(_source.regionsJson),
        // BM1. Batch mode's count and size, only from the main Generate in
        // Batch mode and only for more than one picture. Queue mode, and the
        // Upscale panel's call (which passes overrides), send nothing.
        ...(Object.keys(overrides).length === 0 && _batchGroup()
            ? { batch: _batchGroup() } : {}),
        // An outpaint job's size is its strip-plus-context crop's at the
        // model's own area (CT9); Neo pastes it back at the canvas's size.
        width: _outpaint ? _outpaint.width
          : (parseInt(document.getElementById("paramWidth")?.value) || 768),
        height: _outpaint ? _outpaint.height
          : (parseInt(document.getElementById("paramHeight")?.value) || 768),
        // WP1. The operation and its inputs, from the ONE collection above.
        //
        // Sent only for an image operation: a txt2img body carrying a source
        // is refused by name at admission, and absent stays absent so a
        // blank-Canvas job is byte-identical to a pre-WP1 one.
        operation: _source.operation,
        // WHICH Canvas state this job captured. AR2.1.
        //
        // Unconditional, including txt2img: a blank Canvas is still a document
        // at a revision, and recording it is what lets a queued job be checked
        // against the state it was admitted from. Studio QUEUES -- the owner
        // can paint, undo or open something else while a job waits -- and the
        // Extension has no equivalent because its generate route consumes the
        // payload in the same call.
        ...(_source.document ? { document: _source.document } : {}),
        ...(_source.operation === "txt2img" && _aspectGroup()
            ? { aspect: _aspectGroup() } : {}),
        // WP1.5. The aspect randomizer's inputs, sent for TXT2IMG only --
        // `studio_generation.py:3247` guards its call site with `if is_txt2img:`
        // for the reason that an img2img or inpaint job takes its geometry from
        // the source image. Sent only when a mode is on, so a fixed-size
        // request stays byte-identical and stale pool selections cannot leak
        // into it. The SERVER rolls, before the job is queued.
        
        ...(_source.operation === "txt2img" ? {} : {
          source_image: _source.canvasB64,
          denoising_strength: overrides.denoise ?? _num("paramDenoise", 0.75),
        }),
        ...(_source.operation === "inpaint" ? {
          mask: _source.mask,
          // The four controls the inpaint bar has always shown. Sent, because
          // the server accepts them and a visible control that reaches nothing
          // is the defect this whole program exists to remove.
          //
          // `Only Masked` is the page's DEFAULT and means full-resolution:
          // crop to the mask, sample it at full size, composite back. The
          // contract defaults the other way, so omitting this field would
          // quietly invert the owner's own default -- which is worse than a
          // dead control, because the picture would come back wrong rather
          // than unchanged.
          inpaint: {
            // `_num` with the CONTRACT'S default, not `|| 0`.
            //
            // These three fallbacks fire when the element is missing, and all
            // three answered 0 -- which for `mask_blur` means no feather at
            // all, and for `fill` means a flat colour rather than the original
            // pixels. The contract documents 4, 1 and 32; the legacy collector
            // says 4 for the blur. A fallback that contradicts the documented
            // default is a silent behaviour change waiting for a renamed id.
            //
            // `_num` also preserves a DELIBERATE 0, which `||` replaced. An
            // owner who drags the blur to 0 means 0.
            //
            // Not `??`: `parseInt(undefined)` is NaN, not undefined, so `??`
            // would have passed NaN straight through to the server.
            mask_blur: _num("paramMaskBlur", 4),
            // An outpaint job is Only masked with no padding, so Neo's crop
            // is the planned strip-plus-context one (CT9). The owner's
            // controls are not moved.
            padding: _outpaint ? 0 : _num("paramPadding", 32),
            fill: _num("paramFill", 1),
            full_resolution: _outpaint ? true
              : (document.getElementById("paramInpaintArea")?.value ?? "1") === "1",
            ...(_softInpaintGroup() ? { soft: _softInpaintGroup() } : {}),
            // Outpaint's "Refine new area" (CT9; owner: "Refine optional"):
            // a light second pass over the new area at about 1:1.
            ...(_outpaint && _outpaint.refine ? { refine: {
              width: _outpaint.refine.width, height: _outpaint.refine.height,
              denoising_strength: 0.35 } } : {}),
          },
        } : {}),
      },
    };
    try {
      const submitted = await lifecycle.submitGenerate(jobParams);
      showToast(
        _i18n("toast.job.queued", "Job queued") + ": " + submitted.job_id,
        "info",
      );
      // F2. Lets a Folio request in use claim this job's picture.
      if (submitted && submitted.job_id) {
        document.dispatchEvent(new CustomEvent("studio:job-submitted",
          { detail: { jobId: String(submitted.job_id) } }));
      }
      // OF1. Non-fatal: the job runs, saved to the default folder, and the
      // owner is told why their folder was not used -- the Extension's
      // `result.notice` (frontend/app.js:2634-2635).
      if (submitted && submitted.notice) showToast(submitted.notice, "info");
      // AR3.5. This is the branch every Studio install takes, and the
      // presentation setup below the `return` was therefore never reached.
      // Only on a SUCCESSFUL submission: a refused one leaves nothing to
      // watch, and dressing the page as busy would be a lie with no job
      // behind it.
      _beginGenerationPresentation();
    } catch (error) {
      showToast(String(error.message || error), "error");
    }
    return;
  }

  if (State.generating || State._preflighting) return;

  // Make Forge's loaded components match the UI before committing. Run with
  // State.generating still false so loadSelectedModelComponents performs the
  // load instead of queueing it; _preflighting guards against a second click
  // during the (possibly multi-second) load.
  State._preflighting = true;
  let ready;
  try {
    ready = await ensureSelectedComponentsLoadedForGenerate();
  } finally {
    State._preflighting = false;
  }
  if (!ready) {
    showToast(
      _i18n("toast.preflight.failed", "Could not load the selected model — generation cancelled"),
      "error",
    );
    return;
  }
  // The preflight awaited; bail if a generation started in the meantime.
  if (State.generating) return;

  // Customize mode exits cleanly before a run starts — no re-mount can
  // happen mid-generation (WP-L3 generation lock).
  if (Customizer.active) Customizer.exit();
  State.generating = true;
  Customizer.updateToggleState();

  // B-002 fix: Re-read live preview toggle state on each gen start to prevent
  // stale State.livePreview from permanently suppressing the preview.
  // Also reset the deferred-hide flag so previous gen's cleanup doesn't interfere.
  State.livePreview = document.getElementById("toggleLivePreview")?.classList.contains("on") ?? true;
  // Re-declare preview demand to the backend right before it matters, in case
  // the toggle was changed via a path that didn't fire its click handler
  // (workflow restore / defaults apply).
  if (window.Progress) window.Progress.sendPreviewConfig();
  State._deferPreviewHide = false;
  State._previewShown = false;       // reset sticky preview flag
  State._resultPreviewActive = false; // dismiss result preview for new gen
  State._peakProgress = 0;           // reset progress high-water mark
  State._lastTotalSteps = 0;         // reset pass detection
  State._lastProgressTime = 0;       // reset gap detection
  State._previewSuppressLogged = false; // reset diagnostic flag

  // Capture base dimensions before generation — hires fix output is larger,
  // but paramWidth/Height must stay at the original base size for the next gen
  State.baseGenW = parseInt(document.getElementById("paramWidth")?.value) || 768;
  State.baseGenH = parseInt(document.getElementById("paramHeight")?.value) || 768;

  const btn = document.getElementById("genBtn");
  const fill = document.getElementById("progressFill");
  _beginGenerationPresentation();

  // Cleanup-on-generate: normalizes only the payload copy; textareas are
  // never rewritten and wildcard calls pass through byte-identical.

  // Collect params from UI
  const w = parseInt(document.getElementById("paramWidth")?.value) || 768;
  const h = parseInt(document.getElementById("paramHeight")?.value) || 768;

  // Collected ABOVE, before the transport split. See `_collectCanvasSource`.
  const { canvasB64, maskB64, regionsJson, isTxt2img } = _source;

  const params = {
    canvas_b64: canvasB64,
    mask_b64: maskB64,
    fg_b64: "null",
    mode: (window.StudioCore?.state?._userMaskMode || maskB64) ? "Edit" : "Create",
    inpaint_mode: "Inpaint",

    prompt:        _preparedPrompt(),
    neg_prompt:    _clean(document.getElementById("paramNeg")?.value || ""),
    steps:         parseInt(document.getElementById("paramSteps")?.value) || 30,
    sampler_name:  document.getElementById("paramSampler")?.value || "DPM++ 2M SDE",
    schedule_type: document.getElementById("paramScheduler")?.value || "Karras",
    cfg_scale:     _num("paramCFG", 5.0),
    denoising:     _num("paramDenoise", 0.81),
    width:         parseInt(document.getElementById("paramWidth")?.value) || 768,
    height:        parseInt(document.getElementById("paramHeight")?.value) || 768,
    seed:          parseInt(document.getElementById("paramSeed")?.value) || -1,

    // Variation seed
    subseed:              document.getElementById("checkExtra")?.checked ? _seedFieldValue("paramVarSeed") : -1,
    subseed_strength:     document.getElementById("checkExtra")?.checked ? _num("paramVarStrengthVal", 0) : 0,
    seed_resize_from_w:   document.getElementById("checkExtra")?.checked ? parseInt(document.getElementById("paramResizeSeedW")?.value) || 0 : 0,
    seed_resize_from_h:   document.getElementById("checkExtra")?.checked ? parseInt(document.getElementById("paramResizeSeedH")?.value) || 0 : 0,

    // Inpaint
    mask_blur:     parseInt(document.getElementById("paramMaskBlur")?.value) || 4,
    inpainting_fill: parseInt(document.getElementById("paramFill")?.value ?? "1"),
    inpaint_full_res: parseInt(document.getElementById("paramInpaintArea")?.value ?? "1"),
    inpaint_pad:   parseInt(document.getElementById("paramPadding")?.value) || 64,

    // Soft Inpainting
    soft_inpaint_enabled: document.getElementById("checkSoftInpaint")?.classList.contains("checked") || false,
    soft_inpaint_schedule_bias:       _num("paramSoftBias", 1.0),
    soft_inpaint_preservation:        _num("paramSoftPreserve", 0.5),
    soft_inpaint_transition_contrast: _num("paramSoftContrast", 4.0),
    soft_inpaint_mask_influence:      _num("paramSoftMaskInf", 0.0),
    soft_inpaint_diff_threshold:      _num("paramSoftDiffThresh", 0.5),
    soft_inpaint_diff_contrast:       _num("paramSoftDiffContrast", 2.0),

    // Hires Fix
    hr_enable:     document.getElementById("checkHires")?.classList.contains("checked") || false,
    hr_upscaler:   document.getElementById("paramHrUpscaler")?.value || "Latent",
    hr_scale:      _num("paramHrScale", 2.0),
    hr_steps:      parseInt(document.getElementById("paramHrSteps")?.value) || 0,
    hr_denoise:    _num("paramHrDenoise", 0.3),
    hr_cfg:        _num("paramHrCFG", 0),
    hr_checkpoint: document.getElementById("paramHrCheckpoint")?.value || "Same",

    // ADetailer
    ad_enable:     document.getElementById("checkAD")?.classList.contains("checked") || false,
    ad_slots:      [1, 2, 3].map(n => ({
      enable:     document.getElementById(`checkAD${n}`)?.classList.contains("checked") || false,
      model:      document.getElementById(`paramAD${n}Model`)?.value || "None",
      confidence: _num(`paramAD${n}Conf`, 0.3),
      denoise:    _num(`paramAD${n}Denoise`, 0.4),
      mask_blur:  parseInt(document.getElementById(`paramAD${n}Blur`)?.value) || 4,
      prompt:     _clean(document.getElementById(`paramAD${n}Prompt`)?.value || ""),
      neg_prompt: "",
      loras:      window.ADLoRAStack?.payloadForSlot?.(n) || [],
    })),

    // Regional (ControlNet travels in the request group, requestField())
    regions_json:  _cleanRegionsJson(regionsJson),

    // Settings
    session_id: SESSION_ID,
    save_outputs: State.saveOutputs,
    save_format: State.saveFormat || "png",
    save_quality: getOutputQualityForFormat(State.saveFormat) ?? OUTPUT_QUALITY_DEFAULTS.jpeg,
    save_lossless: State.saveLossless || false,
    embed_metadata: State.embedMetadata ?? true,
    save_dir: State.saveDir || "",
    save_tree: State.saveTree || "studio",
    is_txt2img: isTxt2img,

    // Auto Watermark — composited onto the final image server-side.
    // Only in legacy generation-time mode; in export mode (the default)
    // generated files stay clean and stamping happens at Save/Export, so
    // reusing any output as an img2img source never bakes a mark in.
    watermark_enable: !!State.watermarkEnable
      && (State.watermarkApplyMode || "export") === "generation",
    watermark_name: State.watermarkName || "",
    watermark_position: State.watermarkPosition || "bottom-right",
    watermark_opacity: State.watermarkOpacity ?? 1.0,
    watermark_scale: State.watermarkScale ?? 0.15,
    watermark_margin: State.watermarkMargin ?? 16,
    watermark_rotation: State.watermarkRotation ?? 0,

    // Extension bridge args
    extension_args: ExtensionBridge.collectArgs(),
    // UX-015: Tell backend which extensions are disabled so it can suppress their scripts
    disabled_extensions: [...ExtensionBridge._disabled],

    // Studio-native dynamic prompt expansion (wildcards + {a|b|c}).
    // Backend reads its own stored config for the wildcard folder; only
    // the on/off flag is request-scoped.
    studio_dynamic_prompts_enabled:
      document.getElementById("toggleStudioDynPrompts")?.classList.contains("on") ?? true,

    // UX-018: AR Randomizer
    ...(window.getARConfig?.() || {}),
  };

  // Update status bar
  StatusBar.setDimensions(params.width, params.height);

  try {
    const result = await API.generate(params);
    State.lastResult = result;

    if (result.error) {
      showToast(result.error, "error");
    } else if (result.images && result.images.length) {
      // Surface Studio-native dynamic prompt warnings (missing/empty
      // wildcards, max-depth recursion) as a single combined toast so
      // the user knows their prompt didn't expand cleanly.
      const _dpWarnings = result?.settings?.studio_dynamic_prompts_warnings;
      if (Array.isArray(_dpWarnings) && _dpWarnings.length) {
        const _label = _dpWarnings.length === 1
          ? _dpWarnings[0]
          : `${_dpWarnings.length} wildcard warnings — see console`;
        showToast(_label, "info");
        console.warn("[Studio] Dynamic prompts:", _dpWarnings);
      }
      // FR-009 / WP-L2: zip the parallel response arrays into SessionEntry
      // objects and prepend to the session (newest first, capped at the
      // user-configured limit).
      const _customSaveDir = (State.saveDir || "").trim();
      const _srvEntries = result.session_entries || [];
      // image_paths only appends on save SUCCESS, so it's parallel to
      // images only when every save succeeded — the per-image truth is
      // session_entries[i].path; this is just the fallback's guard.
      const _pathsAligned = !!(result.image_paths && result.image_paths.length === result.images.length);
      const _batchTs = Date.now();
      const newEntries = result.images.map((b64, i) => {
        const srv = _srvEntries[i] || {};
        const savedPath = (srv.source === "saved" && srv.path)
          ? srv.path
          : (_pathsAligned ? result.image_paths[i] : "");
        // Extract original filename (without extension) from the server path
        const _base = (savedPath || srv.path || "").replace(/\\/g, "/").split("/").pop() || "";
        const filename = _base.replace(/\.[^.]+$/, ""); // strip extension
        let source, url, canDeleteFile = false;
        if (srv.source === "scratch" && srv.path) {
          // Unsaved result the backend wrote to session scratch. Served by
          // /studio/file (exact registered path) — works in both Gradio and
          // standalone mode, unlike /file= which Gradio handles itself.
          source = "scratch";
          canDeleteFile = true;
          url = _studioFileUrl(srv.path);
        } else if (savedPath) {
          source = "saved";
          // Forge's /file= route only serves its own output tree. When the
          // user points auto-save at a custom folder, route through
          // /studio/file instead — it allowlists the exact files Studio
          // wrote, so custom-folder saves display without retaining base64.
          url = _customSaveDir ? _studioFileUrl(savedPath) : `${API.base}/file=${savedPath}`;
        } else {
          // No file anywhere (save skipped AND scratch write failed):
          // keep the data URL, same lifecycle as a Live entry.
          source = "live";
          url = b64;
        }
        if (savedPath) window.Education?.notifySaved?.(savedPath);
        const _srvId = srv.entry_id || "";
        const entryId = _srvId || `live-${_batchTs}-${_liveEntrySeq++}`;
        return {
          sessionId: SESSION_ID,
          entryId,
          source,
          canDeleteFile,
          url,
          // session_thumb only resolves server-minted ids; entries without
          // one (live fallback, or saved without registration) show full-res.
          thumbUrl: _srvId
            ? `${API.base}/studio/session_thumb?id=${encodeURIComponent(_srvId)}&size=256`
            : url,
          // b64 retention: only the newest entry of this batch keeps the
          // base64 (canvas fast path); everything else resolves on demand.
          b64: (i === 0 || source === "live") ? b64 : null,
          infotext: (result.infotexts || [])[i] || "",
          filename,
          contentHash: (result.content_hashes || [])[i] || "",
          floatPath: (result.float_paths || [])[i] || "",
          maskPath: (result.mask_paths || [])[i] || "",
          floatStats: (result.float_stats || [])[i] || null,
          width: result.settings?.width || 0,
          height: result.settings?.height || 0,
          ts: _batchTs,
        };
      });
      // Drop cached base64 from all previous entries ("live" exempt — the
      // data URL is the image itself).
      for (const e of State.sessionEntries) {
        if (e.source !== "live") e.b64 = null;
      }
      State.sessionEntries = [...newEntries, ...State.sessionEntries];
      _applySessionLimit();
      State.selectedOutputIdx = 0;
      renderOutputGallery();
      addHistoryEntry(`Generate (seed ${result.seed})`);
      const _genElapsed = ((Date.now() - State._genStartTime) / 1000).toFixed(1);
      showToast(`Generated ${result.images.length} image${result.images.length > 1 ? "s" : ""} in ${_genElapsed}s`, "success");
      // Non-fatal server notice (e.g. an untrusted custom save folder was skipped).
      if (result.notice) showToast(result.notice, "info");
      _notifyTab(`Done — ${_genElapsed}s`);

      // Show result in viewport preview (replaces live preview)
      _showResultPreview(0);

      // Store last result on engine state for Send to Lab etc (use data URL version)
      if (window.StudioCore) window.StudioCore.state.lastResult = _pickOutputSource(0);

      // Store resolved seed for recycle button (don't auto-fill — default is random)
      if (result.seed > 0) {
        State.lastSeed = result.seed;
      }

      // UX-013: If model was unloaded, generation reloaded it — refresh status bar
      const statusModel = document.getElementById("statusModel");
      if (statusModel?.classList.contains("model-unloaded")) {
        API.modelStatus().then(s => {
          if (s.loaded && s.title) StatusBar.setModel(s.title.split("[")[0].trim());
        }).catch(() => {});
      }
    } else {
      showToast(_i18n("toast.gen.noImages", "No images generated"), "error");
    }
  } catch (e) {
    console.error("[Studio] Generation failed:", e);
    showToast(_i18n("toast.gen.failed", "Generation failed: " + e.message, { error: e.message }), "error");
  }

  State.generating = false;
  Customizer.updateToggleState();
  _endGenerationPresentation();

  // Apply any model/VAE switch the user queued while this generation was
  // running. forge_model_reload() destroys shared.sd_model, which would
  // corrupt Forge's weakref tracking if it fired during process_images();
  // we defer the switch to here where the pipeline is idle. Model first,
  // then VAE — the VAE handler resolves against the currently loaded
  // checkpoint, so the model needs to settle first. The model path goes
  // through loadSelectedModelComponents so TE/VAE/row state stays in
  // sync (e.g. no leftover Anima TE after switching to SDXL).
  if (State._pendingModelSwitch) {
    const title = State._pendingModelSwitch;
    State._pendingModelSwitch = null;
    const modelSelect = document.getElementById("paramModel");
    if (modelSelect) {
      modelSelect.value = title;
      if (typeof window.loadSelectedModelComponents === "function") {
        await window.loadSelectedModelComponents("post-generation");
      } else {
        modelSelect.dispatchEvent(new Event("change"));
      }
    }
  }
  if (State._pendingVAESwitch) {
    const name = State._pendingVAESwitch;
    State._pendingVAESwitch = null;
    const vaeSelect = document.getElementById("paramVAE");
    if (vaeSelect) {
      vaeSelect.value = name;
      vaeSelect.dispatchEvent(new Event("change"));
    }
  }

  // UX-013: Refresh VRAM readout after generation
  _refreshVRAM();

  // Hide live preview thumbnail (deferred if tab is in background)
  // Skip if result preview is now active (gen succeeded and preview is showing results)
  if (!State._resultPreviewActive) _hidePreview();
}


// ═══════════════════════════════════════════
// PREVIEW HELPER
// ═══════════════════════════════════════════

// Hides the live preview thumbnail. If the tab is hidden when gen finishes,
// defer the hide until the user returns (so it doesn't vanish mid-generation
// from their perspective when they switch back).
function _hidePreview() {
  if (document.hidden && State.generating === false) {
    State._deferPreviewHide = true;
    return;
  }
  // Diagnostic: log unexpected hides during generation
  if (State.generating) {
    console.warn("[Studio] _hidePreview called DURING generation — stack:", new Error().stack?.split("\n").slice(1, 4).join(" <- "));
  }
  const wrap = document.getElementById("canvasPreviewWrap");
  if (wrap) wrap.style.display = "none";
  State._deferPreviewHide = false;
  State._previewShown = false;
  State._resultPreviewActive = false;
  // Reset close button and label
  const closeBtn = document.getElementById("canvasPreviewClose");
  if (closeBtn) closeBtn.style.display = "none";
  const label = document.getElementById("canvasPreviewLabel");
  if (label) label.textContent = _i18n("panels.preview", "Preview");
}

/** Show the viewport preview with a generated result image. */
function _showResultPreview(idx) {
  const wrap = document.getElementById("canvasPreviewWrap");
  const img = document.getElementById("canvasPreview");
  const closeBtn = document.getElementById("canvasPreviewClose");
  const label = document.getElementById("canvasPreviewLabel");
  if (!wrap || !img) return;

  const imgSrc = _pickOutputSource(idx);
  if (!imgSrc) return;

  img.src = imgSrc;
  _makeResultDraggable(img, idx);
  wrap.style.display = "";
  State._resultPreviewActive = true;
  State._previewShown = true;
  if (closeBtn) closeBtn.style.display = "";
  if (label) label.textContent = _i18n("panels.result", "Result");
}


/**
 * Give the result preview a real drag-out, the way the Gallery lightbox has.
 *
 * A bare `<img>` drag hands the receiving application a browser-synthesised
 * copy named after the URL path -- which is why dragging the finished result
 * produced "a PNG instead of my saved output". `gallery.js` already solved
 * this and wrote down why:
 *
 *     the <img> src is already the /full/ URL so external apps receive the
 *     right bytes, but they name the file from the URL path ("123" instead of
 *     the real filename). DownloadURL fixes that.
 *
 * The same three formats are set here, for the same reasons: `DownloadURL` is
 * honoured by Chromium, and Firefox ignores it and falls back to
 * `text/x-moz-url` / `text/uri-list`.
 *
 * HONEST LIMIT: this names and types the file correctly and hands over the
 * exact bytes the server holds for that result. It is still a COPY -- a web
 * page cannot hand out a reference to a file on disk, so this can never become
 * a drag of the file in the results folder itself.
 */
function _makeResultDraggable(img, idx) {
  if (!img) return;
  const entry = State.sessionEntries && State.sessionEntries[idx];
  if (!entry || !entry.url) return;
  img.draggable = true;
  if (img._resultDragHandler) {
    img.removeEventListener("dragstart", img._resultDragHandler);
  }
  const handler = (e) => {
    try {
      const url = new URL(entry.url, window.location.origin).href;
      // The extension the SERVER gave this result, not a guess: the delivery
      // handle carries it, and the media type travels beside it.
      const tail = decodeURIComponent(entry.url.split("?")[0].split("/").pop() || "");
      // NM2. The extension from a name that HAS one, else from the media
      // type: a result's address used to end in "/studio/file", which made
      // every dragged result "<name>.file".
      const EXT_OF = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/avif": "avif" };
      const ext = (/\.([a-z0-9]{2,5})$/i.exec(tail) || [])[1]?.toLowerCase()
        || EXT_OF[entry.mediaType] || "png";
      const mime = ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
                      webp: "image/webp", avif: "image/avif" })[ext] || "image/png";
      const name = (entry.filename || tail || "result").replace(/[\\/:*?"<>|]/g, "_");
      const filename = name.toLowerCase().endsWith("." + ext) ? name : `${name}.${ext}`;
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData("DownloadURL", `${mime}:${filename}:${url}`);
      e.dataTransfer.setData("text/uri-list", url);
      e.dataTransfer.setData("text/x-moz-url", url + "\n" + filename);
    } catch (err) {
      // A failed drag must never take the preview down with it.
      console.warn("[Studio] result drag-out unavailable:", err);
    }
  };
  img._resultDragHandler = handler;
  img.addEventListener("dragstart", handler);
}


// ═══════════════════════════════════════════
// HIRES FIX AUTO-DISABLE + WARNING
// ═══════════════════════════════════════════

/** Disable Hires Fix checkbox and update warning state. */
function _disableHiresFix() {
  const check = document.getElementById("checkHires");
  if (check) check.classList.remove("checked");
  _updateHiresWarning();
}

/** Show/hide hires warning icon based on dimensions and enabled state. */
function _updateHiresWarning() {
  var icon = document.getElementById("hiresWarnIcon");
  if (!icon) {
    // Inject warning icon next to "Hires Fix" header on first call
    var header = document.getElementById("checkHires")?.closest(".collapse-header");
    if (!header) return;
    icon = document.createElement("span");
    icon.id = "hiresWarnIcon";
    icon.innerHTML = "&#x26A0;";
    icon.dataset.i18nTitle = "tooltip.bigOutputWarning";
    icon.title = (window.I18N && window.I18N.t)
        ? window.I18N.t("tooltip.bigOutputWarning",
            "Output will exceed 2000px on one or both sides. This may cause significant VRAM usage and slow generation on most hardware.")
        : "Output will exceed 2000px on one or both sides. This may cause significant VRAM usage and slow generation on most hardware.";
    icon.style.cssText = "display:none;color:var(--accent);font-size:12px;margin-left:6px;cursor:help;";
    // Insert after the title text
    var title = header.querySelector(".collapse-title");
    if (title) title.after(icon);
    else header.appendChild(icon);
  }
  var hiresEnabled = document.getElementById("checkHires")?.classList.contains("checked");
  if (!hiresEnabled) { icon.style.display = "none"; return; }
  var w = parseInt(document.getElementById("paramWidth")?.value) || 768;
  var h = parseInt(document.getElementById("paramHeight")?.value) || 768;
  var scale = _num("paramHrScale", 2.0);
  var outW = Math.round(w * scale), outH = Math.round(h * scale);
  icon.style.display = (outW > 2000 || outH > 2000) ? "inline" : "none";
  icon.title = "Output will be " + outW + "\u00d7" + outH + ". This may cause significant VRAM usage and slow generation on most hardware.";
}


// ═══════════════════════════════════════════
// TAB NOTIFICATION
// ═══════════════════════════════════════════

const _originalTitle = document.title;
let _titleFlashInterval = null;

function _notifyTab(msg) {
  if (!document.hidden) return; // tab is visible, no need
  // Flash title
  let on = true;
  clearInterval(_titleFlashInterval);
  _titleFlashInterval = setInterval(() => {
    document.title = on ? `✓ ${msg} — Forge Studio` : _originalTitle;
    on = !on;
  }, 800);
  // Stop flashing when tab becomes visible
  const _restore = () => {
    if (!document.hidden) {
      clearInterval(_titleFlashInterval);
      document.title = _originalTitle;
      document.removeEventListener("visibilitychange", _restore);
    }
  };
  document.addEventListener("visibilitychange", _restore);
}

// `_notifyTab` shipped with nothing calling it, in Studio AND in the Extension
// -- a finished feature that never fired. The owner asked for exactly what it
// does: "the tab does not indicate when the image is done."
//
// Bound to the DELIVERY of a result, not to the end of a job: a cancelled or
// failed job also ends, and a tab flashing a tick for a failure would be a
// worse lie than a quiet one. `_notifyTab` returns immediately when the tab is
// visible, so a person watching their own generation is never nagged.
document.addEventListener("studio:result-delivered", () => {
  // THE FINISHED IMAGE REPLACES THE LIVE PREVIEW. AR4.8.
  //
  // `#canvasPreview` is ONE element shared by two things: the progress
  // thumbnail during sampling, and the finished result afterwards. The legacy
  // generate path swapped it over -- `_showResultPreview(0)`, commented
  // "Show result in viewport preview (replaces live preview)" -- but that call
  // sits BELOW the lifecycle `return`, so on every real install it never ran.
  //
  // The owner was therefore left looking at the last mid-diffusion frame: a
  // low-resolution latent decode, washed out and noisy, presented as their
  // finished picture. Their words: "the finished preview looks like shiiiit".
  //
  // This is the fourth thing found below that one `return` -- the progress
  // presentation (AR3.5), the progress messages, the inpaint payload (AR4.7),
  // and now the result swap.
  //
  // Index 0 because `deliverResult` unshifts the new entry and sets
  // `selectedOutputIdx = 0` immediately before announcing.
  try { _showResultPreview(0); } catch (e) {
    console.warn("[Studio] could not show the finished result:", e);
  }
  _notifyTab("Image ready");
});


// ═══════════════════════════════════════════
// PROGRESS HANDLER
// ═══════════════════════════════════════════
// ══════════════════════════════════════════
// GENERATION PRESENTATION  (AR3.5)
// ══════════════════════════════════════════
//
// THE DEFECT THESE CLOSE
//
// All of this used to live INLINE in `doGenerate`, below the lifecycle
// branch's `return`. Every Studio Standalone install is a lifecycle host, so
// on every install it was dead code: the owner was never told a job had
// started, and never told it had ended.
//
// Measured on the real GPU, clicking the real button (AR3.5,
// `Evidence/ar35-live/`):
//
//     t=46.81  btn "5 / 5"  bar 100%  chip "Auto Detail"  status "Ready"
//              ... nothing changes for 41 SECONDS ...
//     t=87.81  btn "5 / 5"  bar 100%  chip "Idle"         status "Ready"
//
// Three of the four indicators said finished while Auto Detail was still
// running. `statusText` never left "Ready" for the whole 102s job, and the
// button was still showing the PREVIOUS job's "7 / 7" when this one started.
//
// The elapsed timer below is the sharpest part of the loss: its whole purpose
// is to replace a stale step count during a gap, which is exactly the 41
// seconds above -- and it never ran.
//
// The Extension does not have this defect. Its `doGenerate` is its only
// submission path, so the identical code always executes. This is a
// Studio-owned regression against inherited behaviour, not a parity gap.
//
// Both are IDEMPOTENT. On a lifecycle host the teardown arrives from the queue
// poll; on a non-lifecycle host from `doGenerate`'s own tail.

function _beginGenerationPresentation() {
  const btn = document.getElementById("genBtn");
  const fill = document.getElementById("progressFill");
  if (btn) {
    btn.textContent = (window.I18N && window.I18N.t) ? window.I18N.t("status.generating", "Generating...") : "Generating...";
    btn.classList.add("generating");
  }
  if (fill) fill.style.width = "0%";
  StatusBar.setStatus("generating");
  Progress.startPolling();

  // A fresh job must not inherit the previous one's progress. Without this the
  // bar stayed at 100% and the button read the old "7 / 7" until the first
  // frame arrived -- measured, not supposed.
  State._peakProgress = 0;
  State._lastTotalSteps = 0;
  State._lastProgressTime = null;

  // Generation timer
  clearInterval(State._genTimerInterval);
  State._genStartTime = Date.now();
  State._genTimerInterval = setInterval(() => {
    const elapsed = ((Date.now() - State._genStartTime) / 1000).toFixed(1);
    // During inter-pass gaps (no progress for >2s), show elapsed time
    // instead of stale step counts from the previous pass
    // Build "Generating... 3.5s" — the localized verb + suffix. The
    // numeric elapsed time and "s" unit are locale-neutral.
    const genTxt = (window.I18N && window.I18N.t) ? window.I18N.t("status.generating", "Generating...") : "Generating...";
    if (State._lastProgressTime && Date.now() - State._lastProgressTime > 2000) {
      if (btn) btn.textContent = `${genTxt} ${elapsed}s`;
    } else if (!State._lastProgressTime) {
      // No progress received yet — show elapsed time
      if (btn) btn.textContent = `${genTxt} ${elapsed}s`;
    }
  }, 200);
}

function _endGenerationPresentation() {
  const btn = document.getElementById("genBtn");
  const fill = document.getElementById("progressFill");
  clearInterval(State._genTimerInterval);
  State._genTimerInterval = null;
  Progress.stopPolling();
  if (btn) {
    // Reset to translated "Generate" while preserving the gen-shine
    // span structure AND the data-i18n attribute so applyToDom() can
    // re-translate this button on later locale switches.
    const lbl = (window.I18N && window.I18N.t) ? window.I18N.t("actions.generate", "Generate") : "Generate";
    btn.innerHTML = '<span class="gen-shine"></span><span data-i18n="actions.generate">' + lbl + '</span>';
    btn.classList.remove("generating");
  }
  if (fill) fill.style.width = "0%";
  StatusBar.setStatus("ready");
}

// The authoritative terminal signal on a lifecycle host.
//
// `studio-model-controls.js` already polls `/api/queue` -- the same view that
// feeds the stage chip, which was the ONE indicator telling the truth during
// the 41-second freeze -- and can say when the running job changes. Reusing it
// rather than inventing a second mechanism follows the precedent that module
// set with `studio:model-state-changed`, and it means the words and the chip
// can never disagree about whether a job is running.
document.addEventListener("studio:generation-running-changed", (event) => {
  if (event.detail && event.detail.running) return;
  if (State.generating) return;   // the non-lifecycle path owns its own tail
  _endGenerationPresentation();
});


function handleProgress(data) {
  // A running lifecycle job counts, even though `State.generating` is false.
  //
  // `doGenerate` takes the lifecycle branch and returns from it; the
  // `State.generating = true` further down belongs to the legacy path and is
  // never reached on a queue host. So this guard rejected EVERY progress
  // message the product can produce, which killed the live preview and the
  // progress bar together -- and it is why both still work in the extension
  // build, where the legacy path runs and does set the flag.
  //
  // The flag is not simply set in the lifecycle branch instead: `doGenerate`
  // itself returns early on `State.generating` (and so do a dozen other
  // controls), so latching it would forbid the owner from queueing a second
  // job -- breaking the feature the queue exists to provide.
  //
  // The right question on a queue host is not "did this page start a job"
  // but "is a job running", which is what the message itself reports.
  const lifecycleActive = !!(data && data.task_id && data.state === "running");
  if (!State.generating && !(window.Live && Live.generating) && !lifecycleActive) return;

  // Track last progress message time for inter-pass gap detection
  State._lastProgressTime = Date.now();

  const fill = document.getElementById("progressFill");
  if (fill) {
    var pct = data.progress * 100;
    // Multi-pass guard: don't let the bar shrink unless a new pass starts.
    // A new pass is detected by total_steps changing (e.g. 30→15 for hires).
    if (data.total_steps > 0 && data.total_steps !== State._lastTotalSteps) {
      // New pass started — allow reset
      State._lastTotalSteps = data.total_steps;
      State._peakProgress = 0;
    }
    // BM1. The next picture of a batch is a new pass too, with the same
    // step budget, so the change of picture is what allows the reset.
    if (data.job_count > 1 && data.job !== State._lastProgressPicture) {
      State._lastProgressPicture = data.job;
      State._peakProgress = 0;
    }
    if (pct >= (State._peakProgress || 0)) {
      State._peakProgress = pct;
      fill.style.width = pct + "%";
    }
  }

  var btn = document.getElementById("genBtn");
  // CN1. A preprocessor fetching its model on first use (as Forge does)
  // says which file, instead of sitting at 0 steps.
  var downloading = typeof data.textinfo === "string" && data.textinfo.indexOf("Downloading ") === 0
    ? data.textinfo.slice("Downloading ".length).replace(/…$/, "") : "";
  if (btn && downloading) {
    btn.textContent = _i18n("ui.controlnet.downloading", "Downloading {file}…", { file: downloading });
  } else if (btn && data.total_steps > 0) {
    // BM1. A batch says which picture first: "2/4 · 7 / 30".
    const picture = data.job_count > 1 ? `${(data.job || 0) + 1}/${data.job_count} · ` : "";
    btn.textContent = picture + data.step + " / " + data.total_steps;
  }

  // Live preview — show on overlay during generation.
  // Once shown, keep it visible until generation completes (even between passes).
  // During active Live Painting, don't overwrite a finished result with
  // a progress thumbnail. During normal T2I, always allow progress updates.
  var preview = document.getElementById("canvasPreview");
  var wrap = document.getElementById("canvasPreviewWrap");
  var liveGuard = window.Live && Live.active && State._resultPreviewActive;
  // Delta protocol: data.preview is non-null ONLY on a fresh decode; most
  // ticks send preview=null and we keep the current image (never clear it).
  // preview_id skips a redundant repaint — e.g. the connect catch-up
  // re-delivering an image we already painted.
  if (data.preview && State.livePreview && !liveGuard) {
    if (preview && data.preview_id !== State._lastPreviewId) {
      State._lastPreviewId = data.preview_id;
      preview.src = data.preview;
      if (wrap) wrap.style.display = "";
      State._previewShown = true;
    } else if (wrap && State._previewShown) {
      wrap.style.display = "";
    }
  } else if (State._previewShown && wrap) {
    // Keep wrap visible between passes — don't hide it just because
    // this progress message has no preview data
    wrap.style.display = "";
  }

  // Diagnostic: log when preview should show but doesn't
  if (data.preview && !State.livePreview) {
    if (!State._previewSuppressLogged) {
      console.warn("[Studio] Preview suppressed — livePreview:", State.livePreview,
        "toggle:", document.getElementById("toggleLivePreview")?.classList.contains("on"),
        "wrap:", wrap?.style.display, "inDOM:", !!wrap);
      State._previewSuppressLogged = true;
    }
  }
}


// ═══════════════════════════════════════════
// CANVAS DISPLAY
// ═══════════════════════════════════════════

// A Studio-owned result — eligible for the raw-pixel import path that
// bypasses browser image decode entirely.
//
// This used to match "/file=", which is the CANONICAL extension's shape: an
// absolute filesystem path in a query string. Standalone abolished those, so
// every real result URL is `/studio/file?path=<opaque handle>` and the test
// never matched — the server branch was unreachable for every image it was
// written for, and the fallback ran every time.
//
// SC1. It happened again. Since NM2 (0.9.15) a result with a name is
// addressed `/studio/file/<name>?path=<handle>` (`API.file`), and this asked
// for the path `/studio/file` exactly: every named result fell through to the
// browser's own decode, silently. On a calibrated Firefox that bakes the
// display's profile into the pixels on every Send to Canvas ("greener and
// greener"). Both shapes are a result; the server selects by the handle alone.
function _studioResultHandle(src) {
  if (typeof src !== "string" || !src) return "";
  try {
    const url = new URL(src, window.location.origin);
    if (url.origin !== window.location.origin) return "";
    if (url.pathname !== "/studio/file" && !url.pathname.startsWith("/studio/file/")) return "";
    return url.searchParams.get("path") || "";
  } catch (_) {
    return "";
  }
}

function _isStudioFileSource(src) {
  return _studioResultHandle(src) !== "";
}

// Exposed so the diagnostic in debug.js derives the handle exactly the way the
// import path does. Two derivations would drift, and the instrument would then
// be measuring a different request than the one it exists to verify.
window.StudioApp = window.StudioApp || {};
window.StudioApp.resultHandle = _studioResultHandle;

// Fetches raw RGBA bytes from /studio/image_pixels (Pillow-decoded,
// ICC-converted to sRGB on the backend). Returns { width, height,
// imageData, profile }. Throws on any failure so the caller falls back
// to <img> + drawImage.
async function _parsePixelResponse(resp) {
  if (!resp.ok) throw new Error("pixel import failed: " + resp.status);
  const w = parseInt(resp.headers.get("X-Width"), 10);
  const h = parseInt(resp.headers.get("X-Height"), 10);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error("pixel import missing dimensions");
  }
  const buf = await resp.arrayBuffer();
  const bytes = new Uint8ClampedArray(buf);
  if (bytes.length !== w * h * 4) {
    throw new Error("pixel import byte length mismatch (expected "
      + (w * h * 4) + ", got " + bytes.length + ")");
  }
  return {
    width: w,
    height: h,
    imageData: new ImageData(bytes, w, h),
    profile: resp.headers.get("X-Color-Profile") || "unknown",
    // M2: the picture's Gallery pixel hash, recorded on the layer it lands on.
    contentHash: resp.headers.get("X-Content-Hash") || "",
  };
}

// M2. The layer now shows this picture: record which (spec 6.1), so the
// Masks panel's "From word..." can find its heatmap capture.
function _recordLayerSource(layer, decoded, opts, w, h) {
  const Core = window.StudioCore;
  if (!Core || !Core.setLayerSource || !layer) return;
  Core.setLayerSource(layer, {
    content_hash: (decoded && decoded.contentHash) || (opts && opts.contentHash) || "",
    width: w, height: h,
  });
}

// Sends the OPAQUE HANDLE, never a URL and never a path. The server resolves
// it through the same result registry that owns the bytes, so the browser
// never names a location on disk and cannot ask for one.
async function _loadServerImagePixels(src) {
  const handle = _studioResultHandle(src);
  if (!handle) throw new Error("not a Studio result handle");
  const resp = await fetch(API.base + "/studio/image_pixels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle: handle }),
  });
  return _parsePixelResponse(resp);
}

// Same contract for images that exist only in the browser (Load Image,
// drag-drop, data-URL results): upload the encoded bytes, the backend
// decodes with Pillow + ICC→sRGB and returns raw RGBA.
async function _loadUploadedImagePixels(dataUrl) {
  const resp = await fetch(API.base + "/studio/import_pixels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_b64: dataUrl }),
  });
  return _parsePixelResponse(resp);
}

// SC1. The same contract for a picture that is only an address: its bytes are
// fetched as they are and uploaded for the server's decode. Throws on any
// failure (a cross-origin address, a 404) so the caller can fall back.
async function _loadFetchedImagePixels(src) {
  const reply = await fetch(src);
  if (!reply.ok) throw new Error("fetch failed: " + reply.status);
  const blob = await reply.blob();
  if (!blob.type.startsWith("image/")) throw new Error("not an image: " + (blob.type || "unknown type"));
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("file read failed"));
    reader.readAsDataURL(blob);
  });
  return _loadUploadedImagePixels(dataUrl);
}

// What kind of thing a source is, for the console: never its contents.
function _sourceKind(src) {
  if (typeof src !== "string" || !src) return "an empty source";
  if (src.startsWith("data:")) return "a data URL";
  if (src.startsWith("blob:")) return "a blob";
  try {
    const url = new URL(src, window.location.origin);
    return (url.origin === window.location.origin ? "this server's " : "another site's ") + url.pathname;
  } catch (_) {
    return "an unreadable address";
  }
}

// Shared import path for local image files (Load Image button + canvas
// drag-drop). The pixels go through the backend decode (Pillow + ICC →
// sRGB) — the browser's own image decode bakes the display ICC into the
// pixels on calibrated Firefox setups, and once that lands on a layer,
// every downstream export / img2img / inpaint carries the dulled colors
// no display setting can undo. Falls back to <img> + drawImage when the
// endpoint is unavailable.
async function _importLocalImageFile(file, opts) {
  if (!file || !file.type.startsWith("image/") || !window.StudioCore) return;
  const Core = window.StudioCore;

  // Read PNG metadata in parallel with the decode
  const metaPromise = (file.type === "image/png" && window.PngMetadata)
    ? PngMetadata.read(file).catch(() => ({}))
    : Promise.resolve({});

  let dataUrl;
  try {
    dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = ev => resolve(ev.target.result);
      r.onerror = () => reject(new Error("file read failed"));
      r.readAsDataURL(file);
    });
  } catch (e) {
    console.error("[Studio] Image import: file read failed", e);
    return;
  }

  let decoded = null;
  try {
    decoded = await _loadUploadedImagePixels(dataUrl);
  } catch (e) {
    console.warn("[Studio] Backend pixel import failed, falling back to browser decode:", e.message || e);
  }
  let img = null;
  if (!decoded) {
    img = new Image();
    img.src = dataUrl;
    try {
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error("image load failed"));
      });
    } catch (e) {
      console.error("[Studio] Image import: decode failed", e);
      return;
    }
  }

  const newW = decoded ? decoded.width : img.naturalWidth;
  const newH = decoded ? decoded.height : img.naturalHeight;
  Core.saveStructuralUndo(opts.undoLabel);
  Core.resizeCanvas(newW, newH);
  const wInput = document.getElementById("paramWidth");
  const hInput = document.getElementById("paramHeight");
  if (wInput) wInput.value = newW;
  if (hInput) hInput.value = newH;
  StatusBar.setDimensions(newW, newH);
  if (window._syncARToSize) window._syncARToSize(newW, newH);

  const S = Core.state;
  const newL = Core.makeLayer(opts.layerName, "paint");
  if (decoded) newL.ctx.putImageData(decoded.imageData, 0, 0);
  else newL.ctx.drawImage(img, 0, 0, newW, newH);
  _recordLayerSource(newL, decoded, opts, newW, newH);
  S.layers.splice(S.activeLayerIdx + 1, 0, newL);
  S.activeLayerIdx++;
  if (window.StudioUI) {
    window.StudioUI.renderLayerPanel();
    window.StudioUI.syncCanvasToViewport();
    Core.zoomFit();
    window.StudioUI.updateStatus();
    window.StudioUI.redraw();
  }
  Core.composite();

  // Apply metadata to UI fields if present
  const meta = await metaPromise;
  if (meta.parameters) {
    _applyInfotextToUI(meta.parameters, { keepSeed: !!opts.keepSeed });
    showToast(`${opts.verb} ${newW}×${newH} (params imported)`, "success");
  } else {
    showToast(`${opts.verb} ${newW}×${newH}`, "success");
  }

  // Auto-disable Hires Fix — imported images are already at native
  // resolution, so hires would double their size unexpectedly.
  _disableHiresFix();
}

function displayOnCanvas(imgSrc, opts) {
  opts = opts || {};
  // Hide any stale preview thumbnail
  const previewWrap = document.getElementById("canvasPreviewWrap");
  if (previewWrap) {
    if (State.generating) console.warn("[Studio] displayOnCanvas hiding preview DURING generation");
    previewWrap.style.display = "none";
    State._resultPreviewActive = false;
    const _cb = document.getElementById("canvasPreviewClose");
    if (_cb) _cb.style.display = "none";
    const _lb = document.getElementById("canvasPreviewLabel");
    if (_lb) _lb.textContent = _i18n("panels.preview", "Preview");
  }

  // Auto-disable Hires Fix — the image is already at final resolution,
  // doubling it again would be unexpected and VRAM-expensive.
  _disableHiresFix();

  if (!window.StudioCore) return;

  // For saved Studio outputs, use backend raw RGBA + putImageData so the
  // canvas receives the same pixels Pillow reads from the autosave file.
  // Browser image decode paths (<img> / ImageBitmap "default") apply
  // Firefox's display ICC during decode on calibrated mode-2 setups, which
  // chromatically desaturates pixels before they ever reach drawImage —
  // confirmed via window.StudioDebug.sampleColorPipelineGrid as the source
  // of Moritz's canvas/export desaturation.
  //
  // Falls back to <img> + drawImage for sources that aren't file-backed
  // (Live Painting results, unsaved data URLs, drag/drop external images)
  // or when /studio/image_pixels is unreachable.
  // Returned, not discarded. Every line below is asynchronous -- a backend
  // pixel fetch, an image load, a decode -- and until now the promise was
  // dropped on the floor, so a caller that needed the Canvas to CONTAIN the
  // image before its next step had nothing to await. The Upscale panel is that
  // caller: it puts the upscaled frame on the Canvas and then submits a
  // generation whose source IS the Canvas.
  return (async () => {
    let decoded = null;
    let imgEl = null;

    if (_isStudioFileSource(imgSrc)) {
      try {
        decoded = await _loadServerImagePixels(imgSrc);
      } catch (e) {
        console.warn("[Studio] Raw pixel import failed, falling back to image import:", e.message || e);
        decoded = null;
      }
    } else if (typeof imgSrc === "string" && imgSrc.startsWith("data:image")) {
      // Data-URL sources (Live results, unsaved outputs) get the same
      // backend decode via upload — the browser decode would bake the
      // display ICC into the pixels on calibrated setups.
      try {
        decoded = await _loadUploadedImagePixels(imgSrc);
      } catch (e) {
        console.warn("[Studio] Uploaded pixel import failed, falling back to image import:", e.message || e);
        decoded = null;
      }
    } else if (typeof imgSrc === "string" && imgSrc) {
      // SC1. Any other address (a blob, another same-origin file): fetch the
      // bytes and give them the same server decode, before the browser's
      // decode is considered at all.
      try {
        decoded = await _loadFetchedImagePixels(imgSrc);
      } catch (e) {
        console.warn("[Studio] Fetched pixel import failed, falling back to image import:", e.message || e);
        decoded = null;
      }
    }

    if (!decoded) {
      // SC1. Said out loud: this is the path that changes colours on a
      // calibrated Firefox, and twice it has been taken for every picture
      // with nobody the wiser.
      console.warn("[Studio] displayOnCanvas: using the browser's own image decode for",
        _sourceKind(imgSrc), "- colours can shift on a colour-managed browser.");
      imgEl = new Image();
      imgEl.src = imgSrc;
      try {
        // `decode()` is tied to the rendering pipeline: while the document is
        // hidden or occluded, Chromium never settles it. Awaiting it as the
        // ONLY gate meant Send to Canvas hung there forever -- no layer, no
        // error, no toast, nothing in the console -- which is precisely the
        // symptom this whole investigation started from. Reproduced live with
        // document.visibilityState === "hidden", on an image whose
        // `complete` was already true at its full 768x768.
        //
        // The load is the real prerequisite for drawImage; decode only avoids
        // a raster hitch on the draw. So load is awaited, and decode is
        // best-effort and bounded.
        await new Promise((resolve, reject) => {
          if (imgEl.complete && imgEl.naturalWidth > 0) { resolve(); return; }
          imgEl.onload = () => resolve();
          imgEl.onerror = () => reject(new Error("image load failed"));
        });
        if (typeof imgEl.decode === "function") {
          await Promise.race([
            imgEl.decode().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 250)),
          ]);
        }
      } catch (e) {
        // Silent until now. Send to Canvas would do NOTHING -- no layer, no
        // message -- whenever the source could not be decoded, and the only
        // trace was this console line. A stale result handle answers
        // /studio/file with a 404 JSON body, which an <img> cannot decode, so
        // the owner saw a dead button and no reason for it.
        console.error("[Studio] displayOnCanvas: failed to load image", e);
        showToast(_i18n("toast.canvas.loadFailed",
          "Could not send to Canvas: that image could not be loaded."), "error");
        return;
      }
    }

    try {
    const Core = window.StudioCore;
    const S = Core.state;
    S.lastResult = imgSrc;

    // Resize canvas to match the output image (handles hires fix). Raw
    // path uses the backend's reported dims; <img> path uses the decoded
    // image's natural dims.
    const outW = decoded ? decoded.width  : (imgEl.naturalWidth  || imgEl.width);
    const outH = decoded ? decoded.height : (imgEl.naturalHeight || imgEl.height);

    // Save undo BEFORE resize so the snapshot captures pre-resize state
    // at the correct dimensions. _restoreStructural already handles
    // dimension changes via canvasW/canvasH in the snapshot.
    if (S.layers.length > 0) {
      Core.saveStructuralUndo(opts.undoLabel || "Generation result");
    }

    if (S.W !== outW || S.H !== outH) {
      Core.resizeCanvas(outW, outH);
    }

    // Width/Height fields follow the canvas. The previous logic clamped
    // to State.baseGenW/H so the next gen wouldn't double up on hires
    // output, but it left the UI mismatched: the canvas showed the
    // upscaled size while the fields showed the base. Mirror the actual
    // canvas dims and let the user adjust down explicitly.
    const paramW = outW;
    const paramH = outH;
    const wEl = document.getElementById("paramWidth");
    const hEl = document.getElementById("paramHeight");
    if (wEl) wEl.value = paramW;
    if (hEl) hEl.value = paramH;
    StatusBar.setDimensions(paramW, paramH);
    if (window._syncARToSize) window._syncARToSize(paramW, paramH);

    // Unified writer — raw path uses putImageData (1:1, no scaling, no
    // browser color management); fallback uses drawImage as before.
    const writePixels = (ctx) => {
      if (decoded) ctx.putImageData(decoded.imageData, 0, 0);
      else ctx.drawImage(imgEl, 0, 0, S.W, S.H);
    };

    if (S.layers.length > 0) {
      if (opts.newLayer) {
        // User-initiated send: always create a new layer on top
        const layerName = opts.layerName || "Imported";
        const newL = Core.makeLayer(layerName, "paint");
        writePixels(newL.ctx);
        _recordLayerSource(newL, decoded, opts, outW, outH);
        S.layers.push(newL);
        S.activeLayerIdx = S.layers.length - 1;
      } else {
        // Pipeline result (upscale, AD): reuse existing "Gen Result" layer or create one
        let genLayer = S.layers.find(l => l.name === "Gen Result");
        if (genLayer) {
          // Move to top if not already there
          const idx = S.layers.indexOf(genLayer);
          if (idx !== S.layers.length - 1) {
            S.layers.splice(idx, 1);
            S.layers.push(genLayer);
          }
          genLayer.ctx.clearRect(0, 0, S.W, S.H);
          writePixels(genLayer.ctx);
          _recordLayerSource(genLayer, decoded, opts, outW, outH);
          genLayer.visible = true;
          S.activeLayerIdx = S.layers.length - 1;
        } else {
          // Create new Gen Result layer at the top of the stack
          genLayer = Core.makeLayer("Gen Result", "paint");
          writePixels(genLayer.ctx);
          _recordLayerSource(genLayer, decoded, opts, outW, outH);
          S.layers.push(genLayer);
          S.activeLayerIdx = S.layers.length - 1;
        }
      }
    }
    if (window.StudioUI) {
      window.StudioUI.renderLayerPanel();
      window.StudioUI.renderHistoryPanel();
      if (window.StudioUI.syncCanvasToViewport) window.StudioUI.syncCanvasToViewport();
      Core.zoomFit();
      window.StudioUI.redraw();
    } else {
      Core.composite();
    }

    // High Precision: bind/unbind the Develop module's float source to
    // match what we just put on the canvas. Sender passes opts.floatPath
    // when the image came from a generation with a sidecar; opts.maskPath
    // is the optional V2 blend-mask sidecar (AD/brush composite). The
    // third arg (imgSrc — the saved image's data URL or /file= URL) is
    // what Develop reads as the canvas pixels for the AD-mask composite.
    // We deliberately pass the source URL instead of letting Develop
    // read from S.canvas, because Studio's redraw is rAF-deferred and
    // the visible canvas isn't guaranteed to contain the new image yet
    // when this fires — that timing race produced the "black square at
    // AD region" bug from V2's first ship.
    try {
      const SD = window.StudioDevelop;
      if (SD && typeof SD.setFloatSource === "function") {
        if (opts.floatPath) {
          // Route sidecars through /studio/file (not Forge's /file=) so they
          // load even when auto-save points at a custom folder outside the
          // Forge output tree. /studio/file serves the default tree too.
          const mUrl = opts.maskPath ? _studioFileUrl(opts.maskPath) : null;
          SD.setFloatSource(_studioFileUrl(opts.floatPath), mUrl, imgSrc, outW, outH, opts.floatStats || null);
        } else {
          SD.setFloatSource(null);
        }
      }
    } catch (e) { /* Develop not loaded yet; ignore */ }
    } catch (e) {
      // Same silence as the load path above: the layer never lands and the
      // owner is told nothing.
      console.error("[Studio] displayOnCanvas: render error", e);
      showToast(_i18n("toast.canvas.renderFailed",
        "Could not send to Canvas: the image could not be drawn."), "error");
    }
  })();
}


// ═══════════════════════════════════════════
// OUTPUT GALLERY
// ═══════════════════════════════════════════

// Result URLs are private and served with no-store. Reuse each existing
// image when a new batch arrives so the server only decodes new thumbnails.
function _renderSessionThumbs(container, strip) {
  const existing = new Map();
  for (const node of container.children) existing.set(node.dataset.entry, node);
  State.sessionEntries.forEach((entry, index) => {
    const src = entry.thumbUrl || entry.url;
    const key = String(entry.entryId || index);
    let node = existing.get(key);
    existing.delete(key);
    if (!node) {
      node = document.createElement("div");
      node.dataset.entry = key;
      const img = document.createElement("img");
      img.loading = "lazy";
      node.appendChild(img);
      if (strip) {
        if (entry.width && entry.height) {
          node.style.aspectRatio = `${entry.width} / ${entry.height}`;
        } else {
          img.addEventListener("load", () => {
            node.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
          }, { once: true });
        }
      }
    }
    const img = node.firstElementChild;
    if (img.getAttribute("src") !== src) img.src = src;
    img.alt = strip ? "" : `Output ${index + 1}`;
    node.className = strip ? "session-thumb" : "output-thumb";
    node.classList.toggle("selected", index === State.selectedOutputIdx);
    node.dataset.idx = String(index);
    const current = container.children[index];
    if (current !== node) container.insertBefore(node, current || null);
  });
  while (container.children.length > State.sessionEntries.length) {
    container.lastElementChild.remove();
  }
}

function renderOutputGallery() {
  const section = document.getElementById("outputSection");
  const grid = document.getElementById("outputGrid");
  const info = document.getElementById("outputInfo");
  if (!grid) return;

  // Show the output section
  if (section) section.style.display = State.sessionEntries.length ? "" : "none";
  const count = document.getElementById("outputCount");
  if (count) count.textContent = State.sessionEntries.length ? String(State.sessionEntries.length) : "";

  // Thumbs use thumbUrl (server-side 256px thumbnails for saved/scratch;
  // the data URL itself for "live") — full-res never loads in the grid.
  _renderSessionThumbs(grid, false);

  // Show infotext for selected image
  _updateOutputInfo();

  // Deck layout: the session strip is a second view of the same arrays
  // (no-op under Classic).
  SessionStrip.render();
}

/** Update the infotext display for the currently selected output image. */
function _updateOutputInfo() {
  const info = document.getElementById("outputInfo");
  if (!info) return;

  const infotext = State.sessionEntries[State.selectedOutputIdx]?.infotext || "";
  if (infotext) {
    const seedMatch = infotext.match(/Seed:\s*(\d+)/);
    const stepsMatch = infotext.match(/Steps:\s*(\d+)/);
    const samplerMatch = infotext.match(/Sampler:\s*([^,]+)/);
    const modelMatch = infotext.match(/Model:\s*([^,]+)/);

    const summary = [
      seedMatch ? `Seed: ${seedMatch[1]}` : null,
      stepsMatch ? `${stepsMatch[1]}st` : null,
      samplerMatch ? samplerMatch[1].trim() : null,
      modelMatch ? modelMatch[1].trim() : null,
    ].filter(Boolean).join(" · ");

    info.innerHTML = `<div class="infotext-summary">${summary || _i18n("infotext.noInfo", "No info")}</div>`
      + `<div class="infotext-full" style="display:none;">${_escapeHtml(infotext)}</div>`;
    info.classList.add("has-info");
    info.onclick = (e) => {
      if (e.target.closest(".infotext-full")) return;
      const full = info.querySelector(".infotext-full");
      if (full) full.style.display = full.style.display === "none" ? "" : "none";
    };
  } else if (State.lastResult?.seed > 0) {
    info.textContent = `Seed: ${State.lastResult.seed}`;
    info.classList.remove("has-info");
    info.onclick = null;
  } else {
    info.textContent = "";
    info.classList.remove("has-info");
    info.onclick = null;
  }
  window.FolioRequests?.syncResultButton();
}


// ═══════════════════════════════════════════
// F2. FOLIO'S PICTURE REQUESTS
// ═══════════════════════════════════════════
//
// Folio ("Ask Studio for a picture") keeps a queue of prompts, each with a
// frame's print size. Studio's SERVER talks to Folio
// (`folio_bridge.FolioRequests`): Folio refuses browser origins, and this page
// only polls /studio/folio/requests. Nothing here generates -- Use fills the
// prompt and the size, and the owner presses Generate.
// Source review: Evidence/source-review/F2-folio-requests.md

const _FOLIO_RATIOS = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 10], [5, 3], [16, 9], [2, 1], [21, 9], [3, 1]];

/** A request's generation size: the current area (the owner's size for the
 *  loaded model, held to 512²..1536²) at the frame's ratio, sides in 64s.
 *  Of the four 64-grid neighbours, the one whose ratio is closest wins (the
 *  frame's shape is what Folio asked for), then the one closest in area --
 *  rounding each side on its own drifted 3:2 to 1.45 at 1536². */
function folioSizeFor(reqW, reqH, curW, curH) {
  const ratio = reqW / reqH;
  const area = Math.min(1536 * 1536, Math.max(512 * 512, (curW || 1024) * (curH || 1024)));
  const w0 = Math.sqrt(area * ratio);
  const grid = (v) => [Math.floor(v / 64), Math.ceil(v / 64)]
    .map(n => Math.min(4096, Math.max(64, n * 64)));
  let best = null;
  for (const w of grid(w0)) {
    for (const h of grid(w0 / ratio)) {
      const r = Math.abs(Math.log(w / h / ratio));
      const a = Math.abs(Math.log(w * h / area));
      if (!best || r < best.r - 1e-9 || (Math.abs(r - best.r) <= 1e-9 && a < best.a)) {
        best = { w, h, r, a };
      }
    }
  }
  return { width: best.w, height: best.h };
}

/** "3:2 landscape", "2:3 portrait", "1:1 square", or "1.41:1 landscape". */
function folioShape(w, h) {
  const r = w / h;
  const long = Math.max(r, 1 / r);
  if (long < 1.02) return "1:1 " + _i18n("folio.requests.square", "square");
  let a = null, b = null;
  for (const [x, y] of _FOLIO_RATIOS) {
    if (Math.abs(long - x / y) / (x / y) < 0.02) { a = x; b = y; break; }
  }
  const name = a === null ? long.toFixed(2).replace(/0+$/, "").replace(/\.$/, "") + ":1"
    : (r > 1 ? a + ":" + b : b + ":" + a);
  const shown = (a === null && r < 1) ? "1:" + name.slice(0, -2) : name;
  return shown + " " + (r > 1 ? _i18n("folio.requests.landscape", "landscape")
                               : _i18n("folio.requests.portrait", "portrait"));
}

const FolioRequests = {
  // absent | offline | unsupported | ready (the server's answer); "off" until the first.
  state: "off",
  requests: [],
  active: null,     // { id, label } -- the request Use was pressed for
  open: false,
  _timer: null,
  _polling: false,
  _sending: false,
  _seen: new Set(),       // request ids already announced
  _answered: new Set(),   // request ids a picture was sent for
  _jobs: new Map(),       // job id -> { id, label }: submitted while a request was in use
  _running: false,        // a job is running (studio:generation-running-changed)
  _autoTaking: false,

  // Owner, 2026-12-02: two settings, both off by default. Accepting
  // automatically implies sending the first result back.
  _autoAccept() { return window.Prefs?.get("folio_auto_accept", false) === true; },
  _autoSend() { return this._autoAccept() || window.Prefs?.get("folio_auto_send", false) === true; },

  async init() {
    try { await window.Prefs?.load(); } catch (_) {}
    for (const [id, key] of [["toggleFolioAutoSend", "folio_auto_send"],
                             ["toggleFolioAutoAccept", "folio_auto_accept"]]) {
      const toggle = document.getElementById(id);
      if (!toggle) continue;
      toggle.classList.toggle("on", window.Prefs?.get(key, false) === true);
      // After the generic `.toggle-track` handler has flipped the class.
      toggle.addEventListener("click", () => setTimeout(() => {
        window.Prefs?.set(key, toggle.classList.contains("on"));
        if (key === "folio_auto_accept") this._maybeAutoAccept();
      }, 0));
    }
    // A job submitted while a request is in use is that request's job, so
    // its picture -- and only its picture -- goes back to Folio.
    document.addEventListener("studio:job-submitted", (e) => {
      const jobId = e.detail && e.detail.jobId;
      if (jobId && this.active) this._jobs.set(String(jobId), { ...this.active });
    });
    document.addEventListener("studio:result-delivered", (e) => {
      this._onDelivered(String((e.detail && e.detail.jobId) || ""));
    });
    document.addEventListener("studio:generation-running-changed", (e) => {
      this._running = !!(e.detail && e.detail.running);
      if (!this._running) this._maybeAutoAccept();
    });
    document.getElementById("folioRequestsToggle")?.addEventListener("click", () => {
      this.open = !this.open;
      this.render();
    });
    document.getElementById("folioRequestsList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-folio-action]");
      if (!btn) return;
      const id = btn.dataset.requestId || "";
      const act = btn.dataset.folioAction;
      if (act === "use") this.use(id);
      else if (act === "dismiss") this.dismiss(id);
      else if (act === "stop") { this.active = null; this.render(); }
    });
    document.getElementById("outputToFolio")?.addEventListener("click", () => this.sendSelected());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && this.state !== "absent") this.poll();
    });
    this.poll();
  },

  _schedule(ms) {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.poll(), ms);
  },

  // Every 4 s while Folio answers (10 s in a background tab, which the
  // browser may slow further), 20 s while it is closed or too old for
  // requests, and never again on a machine where Folio has never run.
  // Folio's "Ask Studio" item does not depend on this: the server lists on
  // its own (`FolioRequests.start_keepalive`). Showing the tab polls at once.
  async poll() {
    if (this._polling) return;
    this._polling = true;
    let reply = null;
    try { reply = await API.get("/studio/folio/requests"); } catch (_) { reply = null; }
    this._polling = false;
    const state = (reply && typeof reply.state === "string") ? reply.state : "offline";
    this.state = state;
    this.requests = (state === "ready" && Array.isArray(reply.requests)) ? reply.requests : [];
    // Answered or dismissed in Folio itself: it is no longer anyone's request.
    if (state === "ready" && this.active && !this.requests.some(r => r.id === this.active.id)) {
      this.active = null;
    }
    // A request appearing for the first time is announced once, and the list
    // opens -- the bar alone was easy to miss (owner, 2026-12-02). With
    // automatic accepting on, `_maybeAutoAccept` says what it is doing instead.
    const fresh = this.requests.filter(r => !this._seen.has(r.id));
    fresh.forEach(r => this._seen.add(r.id));
    if (fresh.length && !this._autoAccept()) {
      this.open = true;
      showToast(fresh.length === 1
        ? _i18n("folio.requests.arrived", "Folio asked for a picture: “{label}”",
            { label: fresh[0].label || _i18n("folio.requests.untitled", "Untitled frame") })
        : _i18n("folio.requests.arrivedMany", "Folio asked for {n} pictures", { n: fresh.length }),
        "info");
    }
    this.render();
    if (state !== "absent") this._schedule(state !== "ready" ? 20000 : document.hidden ? 10000 : 4000);
    this._maybeAutoAccept();
  },

  render() {
    // The two settings are offered where Folio is installed, like Send to Folio.
    const installed = this.state !== "absent" && this.state !== "off";
    for (const id of ["folioSettingAutoSend", "folioSettingAutoAccept"]) {
      const row = document.getElementById(id);
      if (row) row.hidden = !installed;
    }
    const box = document.getElementById("folioRequests");
    if (!box) return;
    const count = this.requests.length;
    box.hidden = !(this.state === "ready" && count > 0);
    const badge = document.getElementById("folioRequestsCount");
    if (badge) badge.textContent = String(count);
    document.getElementById("folioRequestsToggle")?.setAttribute("aria-expanded", this.open ? "true" : "false");
    const list = document.getElementById("folioRequestsList");
    if (list) {
      list.hidden = !this.open;
      list.innerHTML = this.requests.map(r => this._itemHtml(r)).join("");
    }
    this.syncResultButton();
  },

  _itemHtml(r) {
    const active = !!(this.active && this.active.id === r.id);
    const id = _escapeHtml(r.id);
    const label = r.label || _i18n("folio.requests.untitled", "Untitled frame");
    const prompt = r.prompt
      ? _escapeHtml(r.prompt)
      : "<em>" + _escapeHtml(_i18n("folio.requests.noPrompt", "No prompt")) + "</em>";
    const primary = active
      ? `<button type="button" class="ar-btn" data-folio-action="stop" data-request-id="${id}">${_escapeHtml(_i18n("folio.requests.stop", "Stop using"))}</button>`
      : `<button type="button" class="ar-btn" data-folio-action="use" data-request-id="${id}" title="${_escapeHtml(_i18n("folio.requests.useTooltip", "Fill the prompt and size from this request. Nothing generates until you press Generate."))}">${_escapeHtml(_i18n("folio.requests.use", "Use"))}</button>`;
    return `<div class="folio-request${active ? " active" : ""}">`
      + `<div class="folio-request-meta"><span class="folio-request-label">${_escapeHtml(label)}</span>`
      + `<span class="folio-request-shape">${_escapeHtml(folioShape(r.width, r.height))}</span></div>`
      + `<div class="folio-request-prompt" title="${_escapeHtml(r.prompt || "")}">${prompt}</div>`
      + `<div class="folio-request-actions">${primary}`
      + `<button type="button" class="ar-btn ar-clear" data-folio-action="dismiss" data-request-id="${id}">${_escapeHtml(_i18n("folio.requests.dismiss", "Dismiss"))}</button></div>`
      + `</div>`;
  },

  /** Fill the prompt, size and any optional fields from one request. Returns
   *  true when it was applied. `quiet` skips the toast (automatic accepting
   *  says its own). */
  use(id, quiet = false) {
    const req = this.requests.find(r => r.id === id);
    if (!req) return false;
    if (State.generating) {
      showToast(_i18n("folio.requests.busy", "Wait for the current generation to finish."), "info");
      return false;
    }
    const fill = (elementId, value) => {
      const el = document.getElementById(elementId);
      if (!el) return;
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    fill("paramPrompt", req.prompt || "");
    // Optional fields: only what Folio sent is touched.
    if (typeof req.negative_prompt === "string") fill("paramNeg", req.negative_prompt);
    if (Number.isInteger(req.seed)) fill("paramSeed", String(req.seed));
    const wEl = document.getElementById("paramWidth");
    const hEl = document.getElementById("paramHeight");
    if (wEl && hEl) {
      const curW = parseInt(wEl.value) || 1024;
      const curH = parseInt(hEl.value) || 1024;
      const size = folioSizeFor(req.width, req.height, curW, curH);
      if (size.width !== curW || size.height !== curH) {
        // As the ratio buttons do: one undo step, then ONE change event --
        // the handler reads both inputs and resizes the canvas once.
        window.StudioCore?.saveStructuralUndo?.("Folio request");
        wEl.value = size.width;
        hEl.value = size.height;
        wEl.dispatchEvent(new Event("change"));
        window._syncARToSize?.(size.width, size.height);
      }
    }
    this.active = { id: req.id, label: req.label || "" };
    this.open = false;
    this.render();
    if (!quiet) {
      showToast(_i18n("folio.requests.using", "Prompt and size set from Folio. Press Generate when ready."), "info");
    }
    return true;
  },

  /** "Accept requests automatically": the oldest request, when nothing is
   *  generating and no request is in use. A Generate that is refused (no
   *  model, say) leaves the request in use, so this waits for the owner
   *  rather than retrying every poll. */
  async _maybeAutoAccept() {
    if (!this._autoAccept() || this.state !== "ready" || this.active
        || this._running || State.generating || this._autoTaking) return;
    const req = this.requests.find(r => !this._answered.has(r.id));
    if (!req) return;
    this._autoTaking = true;
    try {
      if (!this.use(req.id, true)) return;
      await doGenerate();
      // Said after Generate's own "Job queued", which would replace it; a
      // refused Generate has already said why.
      if ([...this._jobs.values()].some(job => job.id === req.id)) {
        showToast(_i18n("folio.requests.autoTaking", "Folio asked for “{label}”. Generating it now.",
          { label: req.label || _i18n("folio.requests.untitled", "Untitled frame") }), "info");
      }
    } finally {
      this._autoTaking = false;
    }
  },

  /** A job made for a request delivered its picture: send it back, or offer to. */
  _onDelivered(jobId) {
    const target = this._jobs.get(jobId);
    if (!target) return;
    this._jobs.delete(jobId);
    if (this._answered.has(target.id)) return;
    // Picture 1 of the job: a batch's later pictures are `<job>-2`, ...
    const entry = (State.sessionEntries || []).find(e => e.entryId === jobId);
    if (!this._handleOf(entry)) return;
    if (this._autoSend()) this._send(target, entry);
    else this._readyToast(target, entry);
  },

  /** A toast that stays until used or closed, with a Send button. */
  _readyToast(target, entry) {
    document.querySelectorAll(".folio-toast").forEach(t => t.remove());
    const el = document.createElement("div");
    el.className = "folio-toast";
    el.setAttribute("role", "status");
    const text = document.createElement("span");
    text.textContent = _i18n("folio.requests.ready", "Picture ready for “{label}”",
      { label: target.label || _i18n("folio.requests.untitled", "Untitled frame") });
    const send = document.createElement("button");
    send.type = "button";
    send.className = "folio-toast-send";
    send.textContent = _i18n("folio.requests.sendNow", "Send to Folio");
    send.addEventListener("click", () => { el.remove(); this._send(target, entry); });
    const close = document.createElement("button");
    close.type = "button";
    close.className = "folio-toast-close";
    close.textContent = "×";
    close.title = _i18n("folio.requests.close", "Close");
    close.addEventListener("click", () => el.remove());
    el.append(text, send, close);
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 30000);
  },

  async dismiss(id) {
    let reply = null;
    try { reply = await API.post("/studio/folio/requests/dismiss", { request_id: id }); } catch (_) { reply = null; }
    if (reply && reply.ok) {
      this.requests = this.requests.filter(r => r.id !== id);
      if (this.active && this.active.id === id) this.active = null;
      this.render();
    } else {
      showToast((reply && reply.error) || _i18n("folio.requests.dismissFailed", "Couldn't dismiss the request"), "info");
    }
  },

  /** The opaque delivery handle a result's address carries, or "" (a
   *  picture with no handle cannot be sent: the server never takes a path). */
  _handleOf(entry) {
    if (!entry || typeof entry.url !== "string") return "";
    try {
      const url = new URL(entry.url, window.location.origin);
      if (!/^\/studio\/file(\/|$)/.test(url.pathname)) return "";
      return url.searchParams.get("path") || "";
    } catch (_) {
      return "";
    }
  },

  syncResultButton() {
    const btn = document.getElementById("outputToFolio");
    if (!btn) return;
    const entry = State.sessionEntries && State.sessionEntries[State.selectedOutputIdx];
    const show = !!(this.active && this.state === "ready" && this._handleOf(entry));
    btn.hidden = !show;
    if (show) {
      btn.title = _i18n("folio.requests.sendTooltipFor", "Send this result to Folio for “{label}”",
        { label: this.active.label || _i18n("folio.requests.untitled", "Untitled frame") });
    }
  },

  sendSelected() {
    const entry = State.sessionEntries && State.sessionEntries[State.selectedOutputIdx];
    if (this.active) this._send(this.active, entry);
  },

  async _send(target, entry) {
    const handle = this._handleOf(entry);
    if (!target || !handle || this._sending || this._answered.has(target.id)) return;
    const btn = document.getElementById("outputToFolio");
    this._sending = true;
    if (btn) btn.disabled = true;
    let reply = null;
    try {
      reply = await API.post("/studio/folio/requests/answer",
        { request_id: target.id, handle, name: entry.filename || "" });
    } catch (e) {
      reply = null;
    }
    this._sending = false;
    if (btn) btn.disabled = false;
    if (reply && reply.ok) {
      showToast(_i18n("folio.requests.sent", "Sent to Folio for “{label}”",
        { label: target.label || _i18n("folio.requests.untitled", "Untitled frame") }), "success");
      this._answered.add(target.id);
      this.requests = this.requests.filter(r => r.id !== target.id);
      if (this.active && this.active.id === target.id) this.active = null;
      this.render();
      this._maybeAutoAccept();
    } else {
      showToast((reply && reply.error) || _i18n("gallery.toast.folioFailed", "Couldn't send to Folio"), "error");
    }
  },
};
window.FolioRequests = FolioRequests;
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => FolioRequests.init());
} else {
  setTimeout(() => FolioRequests.init(), 0);
}


// ═══════════════════════════════════════════
// ACTION HISTORY
// ═══════════════════════════════════════════

function addHistoryEntry(label) {
  const entry = { label, time: new Date() };
  // Trim future entries if we've rewound
  if (State.historyIdx >= 0 && State.historyIdx < State.history.length - 1) {
    State.history = State.history.slice(State.historyIdx);
  }
  State.history.unshift(entry);
  State.historyIdx = 0;
  renderHistory();
}

function renderHistory() {
  const list = document.getElementById("historyList");
  if (!list) return;

  list.innerHTML = State.history.map((entry, i) => {
    const age = formatTimeAgo(entry.time);
    const isCurrent = i === State.historyIdx;
    const isFuture = i < State.historyIdx;
    return `<div class="history-item ${isCurrent ? 'current' : ''}" data-idx="${i}"
                 style="${isFuture ? 'opacity:0.35' : ''}">
      <span class="h-icon">${isCurrent ? '&#x25cf;' : '&#x25cb;'}</span>
      <span class="h-label">${entry.label}</span>
      <span class="h-time">${age}</span>
    </div>`;
  }).join("");

  // Click to rewind
  list.querySelectorAll(".history-item").forEach(item => {
    item.addEventListener("click", () => {
      State.historyIdx = parseInt(item.dataset.idx);
      renderHistory();
      // TODO: actual undo/redo when canvas engine is ported
    });
  });
}

function formatTimeAgo(date) {
  const s = Math.floor((Date.now() - date.getTime()) / 1000);
  if (s < 5) return "now";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}:${String(s % 60).padStart(2, "0")}`;
  return `${Math.floor(m / 60)}h`;
}


// ═══════════════════════════════════════════
// UI INTERACTIONS
// ═══════════════════════════════════════════

// ── Panel disclosure helpers (Advanced tier + enable-gated bodies) ──
// Expander state persists per block under the server preference
// panel_ui = { advanced_open: { "<blockId>": true } }. Enable-gated
// bodies simply follow their checkbox's .checked class.

function _readPanelUi() {
  const v = window.Prefs?.get("panel_ui");
  return (v && typeof v === "object" && !Array.isArray(v)) ? v : {};
}

function _advancedOpen(blockId) {
  const adv = _readPanelUi().advanced_open;
  return !!(adv && typeof adv === "object" && adv[blockId]);
}

function _setAdvancedOpen(blockId, open) {
  const ui = _readPanelUi();
  const adv = (ui.advanced_open && typeof ui.advanced_open === "object"
      && !Array.isArray(ui.advanced_open)) ? ui.advanced_open : {};
  if (open) adv[blockId] = true;
  else delete adv[blockId];
  ui.advanced_open = adv;
  window.Prefs?.set("panel_ui", ui);
}

// Read-modify-write one inner map of panel_ui (blocks_open /
// sections_open). Always posts the whole panel_ui key — inner objects
// are never sent as separate preference keys.
function _setPanelUiFlag(mapKey, id, value) {
  const ui = _readPanelUi();
  const map = (ui[mapKey] && typeof ui[mapKey] === "object"
      && !Array.isArray(ui[mapKey])) ? ui[mapKey] : {};
  map[id] = !!value;
  ui[mapKey] = map;
  window.Prefs?.set("panel_ui", ui);
}

// Re-apply remembered collapse states at boot (keys absent → the markup
// default stands). Runs after Prefs.load() and after layout apply.
// NOTE: when Phase 2 task presets land, preset application is expected
// to overwrite blocks_open wholesale.
function _applyStoredCollapseState() {
  const ui = _readPanelUi();
  const blocks = (ui.blocks_open && typeof ui.blocks_open === "object"
      && !Array.isArray(ui.blocks_open)) ? ui.blocks_open : {};
  for (const [blockId, open] of Object.entries(blocks)) {
    const sec = document.querySelector(
      `#page-generate .collapse-section[data-block="${blockId}"]`);
    const body = sec?.querySelector(".collapse-body");
    if (!body) continue;
    body.classList.toggle("open", !!open);
    body.style.maxHeight = open ? "none" : "";
    sec.querySelector(".collapse-arrow")?.classList.toggle("open", !!open);
  }
  const sections = (ui.sections_open && typeof ui.sections_open === "object"
      && !Array.isArray(ui.sections_open)) ? ui.sections_open : {};
  for (const [id, open] of Object.entries(sections)) {
    const body = document.getElementById(id);
    if (!body) continue;
    body.classList.toggle("collapsed", !open);
    document.querySelector(`.section-header[data-collapse="${id}"]`)
      ?.classList.toggle("collapsed", !open);
  }
  _schedulePanelBadgeRefresh();
}

// Reflect remembered expander state onto each block that has an
// Advanced tier: .adv-open on the section shows its .param-advanced
// members; every toggle caret in the block follows the shared state.
function _syncAdvancedUI() {
  document.querySelectorAll("#page-generate .collapse-section[data-block]").forEach(sec => {
    if (!sec.querySelector(".param-adv-toggle")) return;
    const open = _advancedOpen(sec.dataset.block);
    sec.classList.toggle("adv-open", open);
    sec.querySelectorAll(".param-adv-toggle").forEach(t => t.classList.toggle("open", open));
  });
}

// Show each [data-gate] region only while its enable checkbox is
// checked. Hidden regions keep their values live — generation and
// defaults read inputs by ID regardless of visibility.
function _syncEnableGates() {
  document.querySelectorAll("#page-generate [data-gate]").forEach(el => {
    const on = document.getElementById(el.dataset.gate)?.classList.contains("checked");
    el.style.display = on ? (el.dataset.gateDisplay || "") : "none";
  });
}

// ── Model-adaptive control visibility ───────────────────────────────
// Hides controls that do not apply to the loaded checkpoint's
// architecture (detect_architecture values: sd15, sdxl, sd3, flux1,
// flux2, cosmos, unknown). Hiding is CSS-only on the .param-cell
// wrapper: hidden inputs keep their values and keep riding requests,
// exactly like a collapsed-Advanced value. `unknown` fails open, and
// the "Always show all parameters" setting (panel_ui.arch_show_all)
// makes the whole mechanism inert. The map is the extension point —
// `relabel` is reserved and intentionally unused this pass.
const ARCH_UI_RULES = {
  flux1:  { hide: ["paramClipSkip"], relabel: {} },
  flux2:  { hide: ["paramClipSkip"], relabel: {} },
  cosmos: { hide: ["paramClipSkip"], relabel: {} },
};

function _archShowAll() {
  return _readPanelUi().arch_show_all === true;
}

function _applyArchRules(arch) {
  KleinReferences.sync();
  document.querySelectorAll("#page-generate .arch-hidden")
    .forEach(el => el.classList.remove("arch-hidden"));
  if (_archShowAll()) return;
  const rules = ARCH_UI_RULES[arch];
  if (!rules) return;
  (rules.hide || []).forEach(id => {
    const el = document.getElementById(id);
    if (!el) return; // fail open when the control doesn't exist
    (el.closest(".param-cell") || el).classList.add("arch-hidden");
  });
  // A framed row whose every control is hidden goes too: Clip Skip has a row
  // of its own, and on Anima/FLUX its empty frame stayed (owner, 2026-10-23).
  document.querySelectorAll("#page-generate .param-grid").forEach(grid => {
    const cells = grid.querySelectorAll(":scope > .param-cell");
    if (cells.length && [...cells].every(cell => cell.classList.contains("arch-hidden"))) {
      grid.classList.add("arch-hidden");
    }
  });
}

// ── Toolbar tool tips (name + live shortcut binding) ────────────────
// data-tool-tip key → the button's name source and registry action id.
// Names reuse the existing tools.* locale values with any trailing
// "(X)" key hint stripped, so every locale keeps working; bindings are
// queried from the shortcut registry at show time — never cached — so
// a rebind shows on the very next hover. Fill/Gradient and the three
// lasso types keep their own names while sharing one action.
const TOOL_TIPS = {
  brush:      { name: "tools.brush",      action: "canvas.tool.brush" },
  eraser:     { name: "tools.eraser",     action: "canvas.tool.eraser" },
  eyedropper: { name: "tools.eyedropper", action: "canvas.tool.eyedropper" },
  fill:       { name: "tools.fill",       action: "canvas.tool.fillGradient" },
  gradient:   { name: "tools.gradient",   action: "canvas.tool.fillGradient" },
  shape:      { name: "tools.shape",      action: "canvas.tool.shape" },
  text:       { name: "tools.text",       action: "canvas.tool.text" },
  smudge:     { name: "tools.smudge",     action: "canvas.tool.smudge" },
  blur:       { name: "tools.blur",       action: "canvas.tool.blur" },
  dodge:      { name: "tools.dodgeBurn",  action: "canvas.tool.dodge" },
  clone:      { name: "tools.cloneStamp", action: "canvas.tool.clone" },
  liquify:    { name: "tools.liquify",    action: "canvas.tool.liquify" },
  pixelate:   { name: "tools.pixelate",   action: "canvas.tool.pixelate" },
  select:     { name: "tools.select",     action: "canvas.tool.marquee" },
  ellipse:    { name: "tools.ellipse",    action: "canvas.tool.ellipse" },
  lasso:      { name: "tools.lasso",      action: "canvas.tool.lasso" },
  lassoFree:  { name: "lassoTool.free.tooltip", action: "canvas.tool.lasso" },
  lassoPoly:  { name: "lassoTool.poly.tooltip", action: "canvas.tool.lasso" },
  lassoMag:   { name: "lassoTool.mag.tooltip",  action: "canvas.tool.lasso" },
  wand:       { name: "tools.wand",       action: "canvas.tool.wand" },
  crop:       { name: "tools.crop",       action: "canvas.tool.crop" },
  transform:  { name: "tools.transform",  action: "canvas.tool.transform" },
  mask:       { name: "ctxBar.maskToggle.tooltip", action: "canvas.mask.toggle" },
  colorsSwap: { name: null,               action: "canvas.colors.swap" },
};

// Localized tool name only (used for aria-label and as the tip base).
function _toolTipName(tipKey) {
  const spec = TOOL_TIPS[tipKey];
  if (!spec) return "";
  const def = spec.action ? window.Shortcuts?.getAction?.(spec.action) : null;
  const defName = def ? _i18n(def.i18nKey || "", def.label) : "";
  const raw = spec.name ? _i18n(spec.name, defName || tipKey) : (defName || tipKey);
  return String(raw).replace(/\s*\([^()]*\)\s*$/, "").trim() || defName || tipKey;
}

// Full tip content: "Name · Binding" with the binding(s) resolved from
// the registry at call time; unbound actions show the name alone.
function _toolTipLabel(tipKey) {
  const spec = TOOL_TIPS[tipKey];
  if (!spec) return "";
  const name = _toolTipName(tipKey);
  const S = window.Shortcuts;
  const bindings = (spec.action && S?.getBindings) ? S.getBindings(spec.action) : [];
  const keys = bindings.map(b => S.formatBinding(b)).filter(Boolean).join(" / ");
  return keys ? `${name} · ${keys}` : name;
}

// ── Collapsed-block value badges ────────────────────────────────────
// A compact monospace summary of a block's key values, shown on its
// header only while the block is collapsed (a hidden-but-active value
// stays visible this way). One formatter per block id; the model block
// has no collapse header (always visible), so it carries no badge.

const BADGE_FORMATTERS = {
  sampling() {
    const s = document.getElementById("paramSampler")?.value || "";
    const steps = document.getElementById("paramSteps")?.value || "";
    const cfg = document.getElementById("paramCFG")?.value || "";
    return `${s} · ${steps} · CFG ${cfg}`;
  },
  frame() {
    const w = document.getElementById("paramWidth")?.value || "?";
    const h = document.getElementById("paramHeight")?.value || "?";
    return `${w}×${h}`;
  },
  seedbatch() {
    // Key kept as `seedbatch` deliberately: it is the panel's stored id, so
    // renaming it would silently orphan every saved panel-collapse state.
    // BM1. The batch multiplier, the Extension's own badge, only in Batch
    // mode: Queue mode has no batch to report.
    const seed = (document.getElementById("paramSeed")?.value || "-1").trim();
    const seedPart = seed === "-1" ? "random" : seed;
    const total = _batchPictures();
    return total > 1 ? `${seedPart} · ×${total}` : seedPart;
  },
  hires() {
    if (!document.getElementById("checkHires")?.classList.contains("checked")) return "off";
    const scale = document.getElementById("paramHrScale")?.value || "?";
    // 0 hires steps means "reuse the base step count" (A1111 semantics,
    // honored on both generation paths) — show that, not a literal 0
    const steps = parseInt(document.getElementById("paramHrSteps")?.value, 10) || 0;
    const stepsPart = steps > 0 ? steps : _i18n("panel.hiresStepsBase", "base");
    return `${scale}× ${document.getElementById("paramHrUpscaler")?.value || ""} · ${stepsPart}`;
  },
  adetailer() {
    if (!document.getElementById("checkAD")?.classList.contains("checked")) return "off";
    const n = [1, 2, 3].filter(i =>
      document.getElementById(`checkAD${i}`)?.classList.contains("checked")).length;
    return n ? `${n} slot${n === 1 ? "" : "s"}` : "off";
  },
  upscale() {
    const scale = document.getElementById("paramUpscaleScale")?.value || "?";
    return `${scale}× ${document.getElementById("paramUpscaleModel")?.value || ""}`;
  },
  controlnet() {
    return ControlNetPanel.badge();
  },
};

function _refreshPanelBadges() {
  document.querySelectorAll("#page-generate .collapse-section[data-block]").forEach(sec => {
    const fmt = BADGE_FORMATTERS[sec.dataset.block];
    if (!fmt) return;
    const header = sec.querySelector(".collapse-header");
    const body = sec.querySelector(".collapse-body");
    if (!header || !body) return;
    let badge = header.querySelector(".collapse-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "collapse-badge";
      const title = header.querySelector(".collapse-title");
      if (title) title.after(badge);
      else header.appendChild(badge);
    }
    let text = "";
    if (!body.classList.contains("open")) {
      try { text = fmt() || ""; } catch (_) { /* badge is best-effort */ }
    }
    badge.textContent = text;
  });
}

let _badgeTimer = null;
function _schedulePanelBadgeRefresh() {
  clearTimeout(_badgeTimer);
  _badgeTimer = setTimeout(_refreshPanelBadges, 80);
}

function bindUI() {
  // App tabs
  document.getElementById("appTabs")?.addEventListener("click", e => {
    if (e.target.tagName !== "BUTTON") return;
    document.querySelectorAll("#appTabs button").forEach(b => b.classList.remove("active"));
    e.target.classList.add("active");
    document.querySelectorAll(".app-page").forEach(p => p.classList.remove("active"));
    document.getElementById("app-" + e.target.dataset.app)?.classList.add("active");

    // Re-sync canvas viewport when switching back to Studio —
    // getBoundingClientRect returns 0 while the page is hidden,
    // so any resize events that fired while on another tab left
    // the display canvas at 100×100.
    if (e.target.dataset.app === "studio" && window.StudioUI) {
      requestAnimationFrame(() => {
        window.StudioUI.syncCanvasToViewport();
        if (window.StudioCore) window.StudioCore.zoomFit();
        window.StudioUI.redraw();
      });
    }
  });

  // Toolstrip
  document.getElementById("toolstrip")?.addEventListener("click", e => {
    const btn = e.target.closest(".tool-btn");
    if (!btn || !btn.dataset.tool) return;
    document.querySelectorAll(".tool-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    if (window.StudioCore) {
      window.StudioCore.state.tool = btn.dataset.tool;
    }
  });

  // Mode is always Create — auto-detected by backend from canvas state
  State.mode = "Create";

  // Brush presets
  document.getElementById("brushPresets")?.addEventListener("click", e => {
    const btn = e.target.closest(".brush-preset-btn");
    if (!btn) return;
    document.querySelectorAll(".brush-preset-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
  });

  // Panel tabs
  document.getElementById("panelTabs")?.addEventListener("click", e => {
    if (!e.target.classList.contains("panel-tab")) return;
    document.querySelectorAll(".panel-tab").forEach(t => t.classList.remove("active"));
    e.target.classList.add("active");
    document.querySelectorAll(".panel-page").forEach(p => p.classList.remove("active"));
    document.getElementById("page-" + e.target.dataset.panel)?.classList.add("active");
  });

  // Collapsible sections (Hires Fix, ADetailer, ControlNet, etc).
  // max-height is driven by scrollHeight per toggle so easing matches
  // actual content height. A flag on the element tracks an in-flight
  // transition listener so rapid re-clicks don't stack listeners or
  // leave max-height in a stale state.
  function _toggleCollapseBody(body) {
    if (!body) return;
    const expand = !body.classList.contains("open");
    // Remove any pending listener from a previous in-flight toggle.
    if (body._collapseEndHandler) {
      body.removeEventListener("transitionend", body._collapseEndHandler);
      body._collapseEndHandler = null;
    }
    if (expand) {
      // If we were in the "fully open" state (max-height: none), drop
      // back to a numeric height so the next change can transition.
      if (body.style.maxHeight === "none" || body.style.maxHeight === "") {
        body.style.maxHeight = "0px";
        body.offsetHeight; // reflow
      }
      body.style.maxHeight = body.scrollHeight + "px";
      body.classList.add("open");
      const onEnd = (e) => {
        if (e.propertyName !== "max-height") return;
        // Only release to "none" if we're still open (race-safe).
        if (body.classList.contains("open")) body.style.maxHeight = "none";
        body.removeEventListener("transitionend", onEnd);
        body._collapseEndHandler = null;
      };
      body._collapseEndHandler = onEnd;
      body.addEventListener("transitionend", onEnd);
    } else {
      // Anchor the current scrollHeight as an explicit pixel value so
      // the next assignment to 0 transitions instead of snapping.
      body.style.maxHeight = body.scrollHeight + "px";
      body.offsetHeight; // reflow
      body.style.maxHeight = "0px";
      body.classList.remove("open");
    }
  }

  // Sections that ship with the .open class need an inline max-height
  // on first paint, otherwise the base rule (max-height: 0) hides
  // their content immediately. Run once at init.
  document.querySelectorAll(".collapse-body.open").forEach(el => {
    el.style.maxHeight = "none";
  });

  document.querySelectorAll(".collapse-header").forEach(header => {
    header.addEventListener("click", e => {
      const check = header.querySelector(".collapse-check");
      if (check && (e.target === check || check.contains(e.target))) {
        check.classList.toggle("checked");
        // Update hires warning when Hires Fix checkbox changes
        if (check.id === "checkHires") _updateHiresWarning();
        e.stopPropagation();
        return;
      }
      const body = header.nextElementSibling;
      const arrow = header.querySelector(".collapse-arrow");
      _toggleCollapseBody(body);
      if (arrow) arrow.classList.toggle("open");
      // Persist per-block collapse state (the .collapse-check early
      // return above keeps enable toggles out of this path).
      const blockId = header.closest("[data-block]")?.dataset.block;
      if (blockId && body) {
        _setPanelUiFlag("blocks_open", blockId, body.classList.contains("open"));
      }
    });
  });

  // UX-011: Collapsible section headers (Layers, History, etc.)
  document.querySelectorAll(".section-header[data-collapse]").forEach(header => {
    header.addEventListener("click", e => {
      // Don't collapse if clicking action buttons
      if (e.target.closest(".section-actions")) return;
      const targetId = header.dataset.collapse;
      const body = document.getElementById(targetId);
      const arrow = header.querySelector(".section-arrow");
      if (body) body.classList.toggle("collapsed");
      if (arrow) header.classList.toggle("collapsed");
      // Persist section collapse state (Layers, History, …).
      if (body) {
        _setPanelUiFlag("sections_open", targetId, !body.classList.contains("collapsed"));
      }
    });
  });

  // ===== Panel disclosure: Advanced expanders + enable-gated bodies =====
  // Both mechanisms are CSS visibility only — inputs keep their IDs and
  // positions, and hidden non-default values still apply to generation,
  // defaults save, workflows, and session restore exactly as before.
  // Expander state is remembered per block in the server preference
  // panel_ui = { advanced_open: { "<blockId>": true } }.
  document.querySelectorAll("#page-generate .param-adv-toggle").forEach(t => {
    t.addEventListener("click", () => {
      const sec = t.closest(".collapse-section[data-block]");
      if (!sec) return;
      _setAdvancedOpen(sec.dataset.block, !_advancedOpen(sec.dataset.block));
      _syncAdvancedUI();
    });
  });
  _syncAdvancedUI();
  _syncEnableGates();

  // Collapsed-block value badges: refresh on collapse toggles and
  // header enable-check clicks (this listener runs after the accordion
  // handler on the same element), on the badge-relevant inputs, and on
  // the slot/unit enable checks. Badges never intercept clicks.
  document.querySelectorAll("#page-generate .collapse-section[data-block] .collapse-header")
    .forEach(h => h.addEventListener("click", _schedulePanelBadgeRefresh));
  [
    "paramSampler", "paramSteps", "paramCFG", "paramWidth", "paramHeight",
    "paramSeed", "paramBatch", "paramBatchSize", "paramHrScale",
    "paramHrUpscaler", "paramHrSteps", "paramUpscaleScale", "paramUpscaleModel",
  ].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", _schedulePanelBadgeRefresh);
    el.addEventListener("change", _schedulePanelBadgeRefresh);
  });
  ["checkAD1", "checkAD2", "checkAD3", "checkCN1", "checkCN2", "checkCN3"].forEach(id => {
    document.getElementById(id)?.addEventListener("click", _schedulePanelBadgeRefresh);
  });
  _refreshPanelBadges();

  // ===== UI density (Comfortable / Compact) =====
  // Compact swaps control tokens via body[data-density]; persisted as
  // panel_ui.density and applied at boot (Prefs is loaded before bindUI).
  const _applyDensity = (d) => {
    const compact = d === "compact";
    if (compact) document.body.dataset.density = "compact";
    else delete document.body.dataset.density;
    document.querySelectorAll("#densitySelector .layout-btn").forEach(b => {
      b.classList.toggle("active", (b.dataset.density === "compact") === compact);
    });
  };
  _applyDensity(_readPanelUi().density);
  document.getElementById("densitySelector")?.addEventListener("click", e => {
    const btn = e.target.closest(".layout-btn");
    if (!btn) return;
    const d = btn.dataset.density === "compact" ? "compact" : "comfortable";
    const ui = _readPanelUi();
    ui.density = d;
    window.Prefs?.set("panel_ui", ui);
    _applyDensity(d);
  });

  // ===== Parameter search =====
  // Reveal is a pure class overlay (search-reveal / search-match /
  // search-dim): real collapse, Advanced, and gate state is never
  // toggled and panel_ui is never written, so clearing the search
  // restores the exact pre-search arrangement by removing the overlay.
  {
    const searchInput = document.getElementById("paramSearchInput");
    const searchCount = document.getElementById("paramSearchCount");
    let searchTimer = null;

    const _clearSearchOverlay = () => {
      document.querySelectorAll(
        "#page-generate .search-reveal, #page-generate .search-match, #page-generate .search-dim"
      ).forEach(el => el.classList.remove("search-reveal", "search-match", "search-dim"));
    };

    const _runSearch = () => {
      const q = (searchInput?.value || "").trim().toLowerCase();
      _clearSearchOverlay();
      if (q.length < 2) {
        if (searchCount) searchCount.textContent = "";
        return;
      }
      let total = 0;
      document.querySelectorAll("#page-generate .collapse-section[data-block]").forEach(sec => {
        let matches = 0;
        const title = sec.querySelector(".collapse-header .collapse-title");
        const titleHit = !!(title && title.textContent.toLowerCase().includes(q));
        sec.querySelectorAll(".param-cell > label").forEach(label => {
          const cell = label.parentElement;
          // Arch-hidden cells stay hidden: inapplicable is not the same
          // as tucked away.
          if (cell.classList.contains("arch-hidden")) return;
          if (!label.textContent.toLowerCase().includes(q)) return;
          matches++;
          label.classList.add("search-match");
          // Reveal through the Advanced tier and enable gates.
          for (let n = cell; n && n !== sec; n = n.parentElement) {
            if (n.classList.contains("param-advanced") || n.dataset.gate) {
              n.classList.add("search-reveal");
            }
          }
        });
        if (matches || titleHit) {
          total += matches || 1;
          sec.classList.add("search-reveal");
        } else {
          sec.classList.add("search-dim");
        }
      });
      if (searchCount) {
        searchCount.textContent = total > 0
          ? _i18n("panel.search.count", "{n} matches", { n: total })
          : _i18n("panel.search.noMatches", "No matches");
      }
    };

    const _clearSearch = () => {
      if (searchInput) searchInput.value = "";
      clearTimeout(searchTimer);
      _clearSearchOverlay();
      if (searchCount) searchCount.textContent = "";
    };

    searchInput?.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(_runSearch, 120);
    });
    searchInput?.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.stopPropagation();
        _clearSearch();
        searchInput.blur();
      }
    });
    document.getElementById("paramSearchClear")?.addEventListener("click", _clearSearch);
    window.Shortcuts?.registerHandler("panel.search-focus", () => {
      if (!searchInput || !searchInput.offsetParent) return false;
      searchInput.focus();
      searchInput.select();
      return true;
    });
  }

  // ===== Per-parameter help + tool tips =====
  // One reusable tooltip serves two element kinds: [data-help] cells
  // (content from the help.* i18n namespace) and [data-tool-tip]
  // buttons (localized tool name plus the live shortcut binding,
  // composed at show time so rebinds appear on the next hover). Shows
  // on hover (~400ms delay) and keyboard focus; parameter cells also
  // toggle on label click/tap. The tip never intercepts pointer events
  // and the target carries aria-describedby while visible.
  {
    const tip = document.createElement("div");
    tip.id = "paramHelpTip";
    tip.className = "param-help-tip";
    tip.setAttribute("role", "tooltip");
    tip.hidden = true;
    document.body.appendChild(tip);

    const TIP_SELECTOR = "[data-help], [data-tool-tip]";
    let helpTimer = null;
    let helpCell = null;

    const _tipTextFor = (cell) => {
      if (cell.dataset.toolTip) return _toolTipLabel(cell.dataset.toolTip);
      const key = cell.dataset.help || "";
      // Optional interpolation values, kept current by whoever owns the
      // element (e.g. the VRAM readout) — resolved lazily at show time
      let params = null;
      if (cell.dataset.helpParams) {
        try { params = JSON.parse(cell.dataset.helpParams); } catch (_) {}
      }
      const text = key ? _i18n(key, "", params) : "";
      return (text && text !== key) ? text : "";
    };

    const _helpTarget = (cell) =>
      cell.querySelector("input, select, textarea") || cell;

    const _hideHelp = () => {
      clearTimeout(helpTimer);
      helpTimer = null;
      if (helpCell) _helpTarget(helpCell)?.removeAttribute("aria-describedby");
      helpCell = null;
      tip.hidden = true;
    };

    const _showHelp = (cell) => {
      const text = _tipTextFor(cell);
      if (!text) return;
      helpCell = cell;
      tip.textContent = text;
      tip.hidden = false;
      // Anchor on the whole cell (label + input), not just the label.
      // The label sits directly above the input, so anchoring on it put
      // the tip at label.bottom — right on top of the input the user was
      // about to type into (the tip also shows on focus). Using the cell
      // rect places the tip below the entire field, or above it when
      // there's no room below, so it never covers the input being edited.
      const r = cell.getBoundingClientRect();
      // measure, then clamp to the viewport (flip above when needed)
      tip.style.left = "0px";
      tip.style.top = "0px";
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const x = Math.min(Math.max(8, r.left), window.innerWidth - tw - 8);
      let y = r.bottom + 6;
      if (y + th > window.innerHeight - 8) y = r.top - th - 6;
      tip.style.left = x + "px";
      tip.style.top = Math.max(8, y) + "px";
      _helpTarget(cell)?.setAttribute("aria-describedby", "paramHelpTip");
    };

    document.addEventListener("mouseover", e => {
      const cell = e.target.closest?.(TIP_SELECTOR);
      if (!cell || cell === helpCell) return;
      clearTimeout(helpTimer);
      helpTimer = setTimeout(() => _showHelp(cell), 400);
    });
    document.addEventListener("mouseout", e => {
      const cell = e.target.closest?.(TIP_SELECTOR);
      if (!cell) return;
      if (e.relatedTarget && cell.contains(e.relatedTarget)) return;
      _hideHelp();
    });
    document.addEventListener("focusin", e => {
      const cell = e.target.closest?.(TIP_SELECTOR);
      if (cell) { clearTimeout(helpTimer); _showHelp(cell); }
    });
    document.addEventListener("focusout", e => {
      if (e.target.closest?.(TIP_SELECTOR)) _hideHelp();
    });
    document.addEventListener("click", e => {
      // Touch/click fallback for parameter help only, and only from the
      // label — clicks on inputs never fight with editing, and tool
      // buttons activate their tool rather than toggling the tip.
      const label = e.target.closest?.("[data-help] > label, [data-help] > span");
      if (!label) return;
      const cell = label.closest("[data-help]");
      if (helpCell === cell && !tip.hidden) _hideHelp();
      else { clearTimeout(helpTimer); _showHelp(cell); }
    });

    // Icon-only tool buttons lost their native titles — give them
    // localized accessible names (binding is announced via the tip's
    // aria-describedby on focus, not baked into the name).
    const _applyToolTipAriaLabels = () => {
      document.querySelectorAll("[data-tool-tip]").forEach(el => {
        const name = _toolTipName(el.dataset.toolTip);
        if (name) el.setAttribute("aria-label", name);
      });
    };
    _applyToolTipAriaLabels();
    document.addEventListener("i18n:change", _applyToolTipAriaLabels);
  }

  // Clear generation mask is owned by Canvas UI and its undo transaction.

  // Generate
  const unloadAfterQueue = document.getElementById("unloadAfterQueue");
  if (unloadAfterQueue) {
    unloadAfterQueue.checked = window.Prefs?.get("unload_after_queue", false) === true;
    unloadAfterQueue.addEventListener("change", () => {
      window.Prefs?.set("unload_after_queue", unloadAfterQueue.checked);
      // A job could already be finishing. Skip the normal debounce.
      window.Prefs?.flush();
    });
  }
  document.getElementById("genBtn")?.addEventListener("click", doGenerate);
  // Interrupt and Skip.
  //
  // Both opened with `if (!State.generating) return;` -- the flag the legacy
  // generate path sets and the lifecycle path never reaches -- so on a queue
  // host the click did not even issue the request. Then the server answered
  // `ok: true, cancelled: false` and the page toasted "Interrupting..." over
  // a no-op regardless. Two independent reasons for one dead control.
  //
  // The server is the authority on whether anything is running, so neither
  // gates on page state now, and BOTH report what actually happened rather
  // than what was attempted.
  document.getElementById("interruptBtn")?.addEventListener("click", async () => {
    const btn = document.getElementById("genBtn");
    if (btn) btn.textContent = "Interrupting...";
    let outcome = {};
    try {
      outcome = (await API.interrupt()) || {};
    } catch (error) {
      showToast(String(error.message || error), "error");
      return;
    }
    showToast(
      outcome.cancelled
        ? I18N.t("toast.interrupting", "Interrupting...")
        : String(outcome.message || "Nothing is generating."),
      outcome.cancelled ? "info" : "warn",
    );
  });
  document.getElementById("skipBtn")?.addEventListener("click", async () => {
    let outcome = {};
    try {
      outcome = (await API.skip()) || {};
    } catch (error) {
      showToast(String(error.message || error), "error");
      return;
    }
    showToast(
      outcome.skipped
        ? (outcome.mode === "pass"
            ? I18N.t("toast.skipping", "Skipping this pass. The rest of the batch carries on.")
            : I18N.t("toast.skipStops", "Stopping this job. Anything queued starts next."))
        : String(outcome.message || "Nothing is generating."),
      outcome.skipped ? "info" : "warn",
    );
  });

  // Live Painting.
  //
  // The entry point is gated on the backend declaring itself absent. There is
  // no Live service in the standalone: /studio/live/start answers a refusal,
  // and because the /studio/ catch-all renders every adapter return at 200 and
  // `start()` does not read the body, the button used to turn Live ON over that
  // refusal -- opening the panel, DISABLING Generate, and leaving a 15s
  // watchdog re-submitting forever. The owner's only escape was a reload.
  //
  // Gated on `available === false`, not on `available === true`. A backend that
  // has never heard of the key keeps Live visible, which matters because the
  // Extension's own `get_status()` does not send it. The same reason
  // `Live.start` must never be guarded with `!started.ok`: a real start answers
  // `{"status": "started"}` with no `ok` field at all, so a truthiness check
  // would break Live precisely when it finally works.
  (async () => {
    const btn = document.getElementById("liveToggleBtn");
    if (!btn) return;
    try {
      const status = await API.liveStatus();
      if (status && status.available === false) {
        btn.hidden = true;
        btn.dataset.capability = "absent";
        const panel = document.getElementById("livePanel");
        if (panel) panel.style.display = "none";
      }
    } catch (_) {
      // A status route that cannot answer is not evidence Live is missing --
      // leave the control alone rather than hiding a working feature on a
      // transient failure.
    }
  })();
  document.getElementById("liveToggleBtn")?.addEventListener("click", () => Live.toggle());
  document.getElementById("liveRerollBtn")?.addEventListener("click", () => Live.rerollSeed());
  document.getElementById("liveApplyBtn")?.addEventListener("click", () => Live.apply());

  const liveStrength = document.getElementById("liveStrength");
  if (liveStrength) {
    liveStrength.addEventListener("input", (e) => {
      const v = parseFloat(e.target.value);
      Live.strength = v;
      const display = document.getElementById("liveStrengthVal");
      if (display) display.textContent = v.toFixed(2);
    });
    liveStrength.addEventListener("change", () => Live.onSettingsChanged());
  }

  // Show/hide Live panel when Live toggles
  const origLiveUpdateUI = Live._updateUI.bind(Live);
  Live._updateUI = function () {
    origLiveUpdateUI();
    const panel = document.getElementById("livePanel");
    if (panel) panel.style.display = this.active ? "block" : "none";
    // LV2. Generate is NOT disabled during Live (the Extension disabled it):
    // the owner decided pressing it turns Live off (`doGenerate`).
  };

  // Wire prompt changes to Live
  document.getElementById("paramPrompt")?.addEventListener("input", () => Live.onPromptChanged());
  document.getElementById("paramNeg")?.addEventListener("input", () => Live.onPromptChanged());

  // Standalone upscale. Two legs, deliberately: a checkpoint-free ESRGAN
  // request that a 6 GB card can afford on its own, and — only if the owner
  // asked for refine or Auto Detail — the canonical generation over the
  // result. Refine and AD remain independent; AD alone runs on the ESRGAN
  // output at denoise 0.
  //
  // The comment that used to sit here described a "single-call pipeline" in
  // which one backend request ran ESRGAN plus img2img plus ADetailer. No such
  // request existed: the route refuses both fields by name, so the two
  // checkboxes it names had never run at all.
  document.getElementById("upscaleBtn")?.addEventListener("click", async () => {
    if (!window.StudioCore) { showToast(I18N.t("toast.canvasNotReady", "Canvas not ready"), "error"); return; }
    const Core = window.StudioCore;
    const S = Core.state;

    const upscaler = document.getElementById("paramUpscaleModel")?.value || "R-ESRGAN 4x+";
    const scale = _num("paramUpscaleScale", 2.0);
    const runRefine = document.getElementById("checkUpscaleRefine")?.classList.contains("checked") || false;
    const runAD     = document.getElementById("checkUpscaleAD")?.classList.contains("checked") || false;

    // The Canvas's own flatten, the one Save uses, so a Brightness or Hue layer
    // reaches the result (which then goes on top of it). Develop stays out: it
    // applies to the document, and so to the result, afterwards.
    const imageB64 = Core.exportFlattened("image/png", { applyDevelop: false });

    const newW = (Math.round(S.W * scale) >> 3) << 3;
    const newH = (Math.round(S.H * scale) >> 3) << 3;

    const btn = document.getElementById("upscaleBtn");
    const fill = document.getElementById("progressFill");
    if (btn) { btn.textContent = `Upscaling ${S.W}\u00d7${S.H} \u2192 ${newW}\u00d7${newH}...`; btn.disabled = true; }
    if (fill) { fill.style.width = "100%"; fill.classList.add("indeterminate"); }
    StatusBar.setStatus("loading");

    // Fast VRAM polling during the pipeline
    const _vramPoll = setInterval(() => _refreshVRAM(), 2000);
    await _refreshVRAM();

    const userSteps   = parseInt(document.getElementById("paramUpscaleSteps")?.value) || 20;
    const userDenoise = _num("paramUpscaleDenoise", 0.3);

    // NG-4. The panel's three switches -- upscale, refine, Auto Detail -- now
    // all reach something, in two legs.
    //
    // The FIRST leg is ESRGAN and only ESRGAN. `run_refine` and `run_ad` are
    // refused BY NAME in `forge_headless/image_upscale.py`, and that refusal
    // stays exactly as written: it needs no checkpoint and does no sampling,
    // which is the whole reason the route exists for a 6 GB card. Sending it
    // fields it has always refused, and fields it never reads at all -- the
    // prompt, the sampler, the ad_slots, the save group -- was a payload
    // describing a pipeline nobody had built.
    //
    // The SECOND leg is the refinement, and it is the canonical generation.
    // The upscaled frame goes onto the Canvas, and the Canvas is already what
    // every image operation collects as its source, so "upscale then refine
    // then Auto Detail then save" is a sequence the proven path ALREADY runs.
    // Routing it there rather than building a second pipeline in
    // `forge_headless` is what the handoff asks for in as many words, and it
    // is why queueing, the public job id, Cancel, progress, the result save,
    // the Gallery notification and the metadata all arrive for free and are
    // reported at the correct public-job stage rather than at a stage this
    // panel invented.
    const refining = runRefine || runAD;
    console.log(`[Upscale] ESRGAN${refining ? " -> lifecycle generation" : ""}`);

    let handedOff = false;
    try {
      const r = await fetch(API.base + "/studio/upscale_and_refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_b64: imageB64,
          upscaler, scale,
          run_refine: false,
          run_ad: false,
          // OF1. The Extension saves every upscale (studio_api.py:4513).
          // Only when NOT refining: a refined upscale is saved once, by its
          // generation below, as the Extension saves only the final image.
          save: !refining,
          output: _upscaleOutputGroup(),
        }),
      });
      const data = await r.json();
      if (r.ok && data.ok) {
        // Awaited, so the generation below collects the UPSCALED frame rather
        // than whatever the Canvas held a moment ago. `displayOnCanvas` also
        // moves Width/Height onto the new size, which is what makes the second
        // leg a refinement of this image instead of a rescale of it.
        await displayOnCanvas(data.image, { undoLabel: "Upscale" });
        if (refining) {
          // Refine OFF with Auto Detail ON is a real combination -- "sharpen
          // the faces, leave the picture alone" -- and denoise 0 is how the
          // pipeline says it: the base pass returns the frame it was given and
          // the detail passes still run, because Auto Detail works on crops of
          // the result rather than on the base sampling.
          await doGenerate({
            steps: userSteps,
            denoise: runRefine ? userDenoise : 0,
            forceAutoDetail: runAD,
            // OF1. Saved under `upscaled`, where the Extension's combined
            // upscale-and-refine call puts it, not under `create`.
            outputPurpose: "upscaled",
          });
          // From here the job owns the page exactly as a Generate click would,
          // so this handler must not tidy away the presentation it just
          // started. `doGenerate` has already toasted the job id, or toasted
          // the refusal and started nothing.
          handedOff = true;
        } else {
          // The Extension's message (frontend/app.js:4201): what was saved.
          let msg = `Upscaled to ${data.width}\u00d7${data.height} with ${upscaler}`;
          if (data.filename) msg += ` \u2014 saved ${data.filename}`;
          showToast(msg, "success");
          if (data.notice) showToast(data.notice, "info");
          if (data.save_error) showToast("Upscale not saved: " + data.save_error, "error");
        }
      } else {
        showToast("Upscale failed: " + (data.error || "unknown error"), "error");
      }
    } catch (err) {
      showToast("Upscale error: " + err.message, "error");
      console.error("[Upscale] Pipeline error:", err);
    }

    clearInterval(_vramPoll);
    if (btn) { btn.textContent = "UPSCALE CANVAS"; btn.disabled = false; }
    if (!handedOff) {
      if (fill) { fill.style.width = "0%"; fill.classList.remove("indeterminate"); }
      StatusBar.setStatus("ready");
    }
    _refreshVRAM();
  });

  // Live token counter
  document.getElementById("paramPrompt")?.addEventListener("input", () => TokenCounter.scheduleTokenCount());
  TokenCounter.scheduleTokenCount();

  // Bracket-balance indicators on the static prompt surfaces (regional
  // rows attach per-render in canvas-ui.js via StudioPromptQoL)
  {
    const p = document.getElementById("paramPrompt");
    if (p) _attachBracketIndicator(p, p.closest(".prompt-box") || p.parentElement);
    const n = document.getElementById("paramNeg");
    if (n) _attachBracketIndicator(n, n.closest(".prompt-box") || n.parentElement);
    for (const i of [1, 2, 3]) {
      const ad = document.getElementById(`paramAD${i}Prompt`);
      if (ad) _attachBracketIndicator(ad, ad.closest(".param-cell") || ad.parentElement);
    }
  }

  // Output gallery actions
  document.getElementById("outputToCanvas")?.addEventListener("click", () => {
    // Prefer the same-origin /file= URL when present — autosave is the source
    // of truth on disk; the cached base64 has been observed to drift on Firefox
    // + calibrated wide-gamut. Same-origin file URLs draw to canvas fine (no
    // CORS issue) since they're served by Forge's own /file= route.
    const img = _pickOutputSource(State.selectedOutputIdx);
    const _entry = State.sessionEntries[State.selectedOutputIdx] || {};
    const fpath = _entry.floatPath || "";
    const mpath = _entry.maskPath || "";
    const fstats = _entry.floatStats || null;
    if (img) {
      displayOnCanvas(img, { newLayer: true, layerName: "Output", undoLabel: "Send to canvas", floatPath: fpath, maskPath: mpath, floatStats: fstats, contentHash: _entry.contentHash || "" });
    } else {
      // The third silent path: no selected result means the click did
      // nothing at all, with not even a console line to show for it.
      showToast(_i18n("toast.canvas.noResult",
        "Select a result first."), "info");
    }
  });

  // Gallery click = select, double-click = lightbox (event delegation, bound once)
  const _grid = document.getElementById("outputGrid");
  if (_grid) {
    _grid.addEventListener("click", (e) => {
      const thumb = e.target.closest(".output-thumb");
      if (!thumb) return;
      State.selectedOutputIdx = parseInt(thumb.dataset.idx);
      _grid.querySelectorAll(".output-thumb").forEach(t => t.classList.remove("selected"));
      thumb.classList.add("selected");
      _showResultPreview(State.selectedOutputIdx);
      _updateOutputInfo();
      SessionStrip.render();
    });
    _grid.addEventListener("dblclick", (e) => {
      const thumb = e.target.closest(".output-thumb");
      if (!thumb) return;
      const idx = parseInt(thumb.dataset.idx);
      _openCanvasOutput(idx);
    });

    // Preview click → Gallery detail (saved or ephemeral)
    const _vpPreview = document.getElementById("canvasPreviewWrap");
    if (_vpPreview) {
      _vpPreview.addEventListener("click", (e) => {
        // Close button click
        if (e.target.id === "canvasPreviewClose") {
          _vpPreview.style.display = "none";
          State._resultPreviewActive = false;
          return;
        }
        _openCanvasOutput(State.selectedOutputIdx);
      });
    }

    // Gallery drag → canvas: mousedown on thumb sets pending, mouseup over canvas applies
    _grid.addEventListener("mousedown", (e) => {
      const thumb = e.target.closest(".output-thumb");
      if (!thumb || e.button !== 0) return;
      e.preventDefault(); // Prevent native image drag
      State._galleryDragIdx = parseInt(thumb.dataset.idx);
    });

    // Gallery right-click context menu
    _grid.addEventListener("contextmenu", (e) => {
      const thumb = e.target.closest(".output-thumb");
      if (!thumb) return;
      e.preventDefault();
      const idx = parseInt(thumb.dataset.idx);
      // Remove existing menu
      document.querySelector(".gallery-ctx-menu")?.remove();

      const _ctxEntry = State.sessionEntries[idx] || {};
      const infotext = _ctxEntry.infotext || "";
      const seedMatch = infotext.match(/Seed:\s*(\d+)/);
      const seed = seedMatch ? seedMatch[1] : null;

      const menu = document.createElement("div");
      menu.className = "gallery-ctx-menu";
      const _hasFloatCtx = !!_ctxEntry.floatPath;
      const _exrCtxLabel = _hasFloatCtx ? "Export EXR (High Precision)" : "Export EXR (Standard)";
      menu.innerHTML = [
        { label: "Send to Canvas", action: "canvas" },
        seed ? { label: `Copy Seed (${seed})`, action: "seed" } : null,
        null, // separator
        { label: "Save As…", action: "save-as" },
        { label: _exrCtxLabel, action: "save-exr" },
      ].filter(Boolean).map(item =>
        item.label ? `<div class="gallery-ctx-item" data-action="${item.action}">${item.label}</div>`
                   : '<div class="gallery-ctx-sep"></div>'
      ).join("");
      menu.style.left = e.clientX + "px";
      menu.style.top = e.clientY + "px";
      document.body.appendChild(menu);

      menu.addEventListener("click", async (me) => {
        const action = me.target.dataset?.action;
        if (!action) return;
        menu.remove();
        const imgSrc = _pickOutputSource(idx);
        const fpath = _ctxEntry.floatPath || "";
        const mpath = _ctxEntry.maskPath || "";
        if (action === "canvas" && imgSrc) {
          displayOnCanvas(imgSrc, { newLayer: true, layerName: "Output", undoLabel: "Send to canvas", floatPath: fpath, maskPath: mpath, floatStats: _ctxEntry.floatStats || null, contentHash: _ctxEntry.contentHash || "" });
        } else if (action === "seed" && seed) {
          window.studioCopyText(seed).then(() => showToast(`Seed ${seed} copied`, "success"), () => showToast("Copy failed", "error"));
        } else if (action === "save-exr") {
          await _exportEXR(idx, false);
        } else if (action === "save-as") {
          await _saveAsNative(idx);
        }
      });

      // Close on click outside
      setTimeout(() => {
        document.addEventListener("click", function _close() {
          menu.remove();
          document.removeEventListener("click", _close);
        }, { once: true });
      }, 0);
    });
  }

  // Session strip (deck layout) — same selection semantics as #outputGrid.
  // renderOutputGallery() syncs the grid selection + infotext and re-renders
  // the strip, so both views stay in lockstep.
  const _stripScroll = document.getElementById("sessionStripScroll");
  if (_stripScroll) {
    _stripScroll.addEventListener("click", (e) => {
      const thumb = e.target.closest(".session-thumb");
      if (!thumb) return;
      State.selectedOutputIdx = parseInt(thumb.dataset.idx);
      // Sync selection by toggling classes IN PLACE. Re-rendering here
      // destroys the clicked node mid-double-click — the browser's click
      // counter resets on the replacement node and dblclick (the gallery
      // lightbox) never fires. Same reason the #outputGrid handler
      // toggles classes instead of re-rendering.
      _stripScroll.querySelectorAll(".session-thumb").forEach(t =>
        t.classList.toggle("selected", parseInt(t.dataset.idx) === State.selectedOutputIdx));
      document.querySelectorAll("#outputGrid .output-thumb").forEach(t =>
        t.classList.toggle("selected", parseInt(t.dataset.idx) === State.selectedOutputIdx));
      _showResultPreview(State.selectedOutputIdx);
      _updateOutputInfo();
    });
    _stripScroll.addEventListener("dblclick", (e) => {
      const thumb = e.target.closest(".session-thumb");
      if (!thumb) return;
      _openCanvasOutput(parseInt(thumb.dataset.idx));
    });
  }

  /** Build a navContext from the current Canvas batch. Each slot carries
   * everything Gallery needs for ephemeral fallback (b64Url, filename,
   * infotext) plus the hash for the saved-image lookup path. */
  function _buildCanvasNavContext() {
    return State.sessionEntries.map((e) => ({
      hash: e.contentHash || "",
      // Gallery's ephemeral view tolerates a same-origin file URL here
      // (it feeds <img src>, fetch(), displayOnCanvas, and a download
      // anchor — all URL-capable), so older entries don't need base64.
      b64Url: e.b64 || e.url,
      filename: e.filename || "",
      infotext: e.infotext || "",
      // High Precision sidecar — Gallery threads this through to Develop
      // via setFloatSource when the detail view opens.
      floatPath: e.floatPath || "",
      // V2: blend-mask sidecar (AD/brush composite). When present,
      // Develop will composite canvas-uint8 over the float buffer.
      maskPath: e.maskPath || "",
      // Privacy-safe HP source stats for the Develop quality badge.
      floatStats: e.floatStats || null,
    }));
  }

  /** Open Canvas output `idx` in Gallery's detail view. Always opens
   * ephemeral immediately so the user sees the image + prompt without
   * waiting for any DB round-trip. If the slot has a hash, kick off a
   * background upgrade that swaps the overlay to DB-backed mode the
   * moment the row resolves (gaining rename / Browse / tags etc.).
   * Returns true if Gallery is loaded; false if the IIFE hasn't booted. */
  function _openCanvasOutput(idx) {
    if (!window.StudioGallery) return false;
    const ctx = _buildCanvasNavContext();
    const slot = ctx[idx];
    if (!slot) return false;
    window.StudioGallery.openEphemeral(slot, ctx);
    if (slot.hash && State.saveOutputs && window.StudioGallery.upgradeByHash) {
      // Fire-and-forget. upgradeByHash runs identity checks before
      // mutating state, so a stale promise won't clobber a user's
      // subsequent navigation.
      window.StudioGallery.upgradeByHash(slot.hash);
    }
    return true;
  }

  // Gallery drag release — check if over canvas area
  document.addEventListener("mouseup", e => {
    if (State._galleryDragIdx == null) return;
    const idx = State._galleryDragIdx;
    State._galleryDragIdx = null;
    // Check if released over canvas area
    const canvasArea = document.getElementById("canvasArea");
    if (canvasArea && canvasArea.contains(e.target)) {
      const img = _pickOutputSource(idx);
      const _dragEntry = State.sessionEntries[idx] || {};
      if (img) displayOnCanvas(img, { newLayer: true, layerName: "Output", undoLabel: "Drag to canvas", floatPath: _dragEntry.floatPath || "", maskPath: _dragEntry.maskPath || "", floatStats: _dragEntry.floatStats || null, contentHash: _dragEntry.contentHash || "" });
    }
  });

  // External file drop on canvas
  const _canvasArea = document.querySelector(".canvas-area");
  if (_canvasArea) {
    _canvasArea.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
    _canvasArea.addEventListener("drop", e => {
      e.preventDefault();
      // External file drop - backend-decoded so the browser's image
      // decode can't bake the display ICC into the layer pixels.
      const file = e.dataTransfer.files?.[0];
      if (!file) return;
      // A PSD is a DOCUMENT, not an image to place on the current one, so it
      // takes a different route. Matched on the extension because browsers
      // disagree about the MIME type -- Chrome says "image/vnd.adobe.photoshop"
      // on some systems and "" on others, and a dropped project that silently
      // did nothing would be the worst of the three outcomes.
      if (/\.psd$/i.test(file.name)) {
        window.StudioUI?.openPSD?.(file);
        return;
      }
      if (file.type.startsWith("image/")) {
        _importLocalImageFile(file, { undoLabel: "Drop image", layerName: "Dropped", verb: "Dropped", keepSeed: true });
      }
    });
  }
  // High Precision: post the selected output to the EXR exporter. Uses
  // the .float32.bin sidecar when available (true float pixels). Falls
  // back to the 8-bit image_b64 otherwise — still emits a valid EXR for
  // pipeline compatibility, just without precision gain.
  async function _exportEXR(idx, toGallery) {
    if (idx == null || idx < 0) return;
    const _exrEntry = State.sessionEntries[idx] || {};
    const floatPath = _exrEntry.floatPath || "";
    const maskPath  = _exrEntry.maskPath  || "";
    // Backend wants image_b64. Pull from the saved /file= URL when one
    // exists (byte-faithful to disk); fall back to the cached base64 only
    // for unsaved outputs.
    const imgSrc = await _resolveOutputAsB64(idx);
    if (!floatPath && !imgSrc) return;
    // Float sidecar requires accurate dims so the backend can reshape it.
    // Probe the corresponding image (any of the parallel sources) for its
    // natural dimensions — the active canvas size may differ if the user
    // resized after generation.
    let w = 0, h = 0;
    if (floatPath && imgSrc) {
      try {
        await new Promise((resolve) => {
          const probe = new Image();
          probe.onload = () => { w = probe.naturalWidth; h = probe.naturalHeight; resolve(); };
          probe.onerror = () => resolve();
          probe.src = imgSrc;
        });
      } catch (e) { /* fall through with w=h=0 */ }
    }
    const subfolder = toGallery ? "" : "downloads";
    const stem = (_exrEntry.filename || "").trim();
    const body = {
      float_path: floatPath,
      // V2: when a mask sidecar exists, also send image_b64 so the
      // backend can composite canvas-uint8 over the float buffer in
      // AD/brush regions before writing the EXR.
      mask_path: (floatPath && maskPath) ? maskPath : "",
      image_b64: (floatPath && maskPath) ? (imgSrc || "") : (floatPath ? "" : (imgSrc || "")),
      width:  floatPath ? w : 0,
      height: floatPath ? h : 0,
      subfolder: subfolder,
      filename: stem || null,
    };
    try {
      const r = await fetch(API.base + "/studio/export/exr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (data.ok) {
        showToast("Exported " + data.filename, "success");
      } else {
        showToast(data.error || "EXR export failed", "error");
      }
    } catch (e) {
      console.error("[Studio] EXR export failed:", e);
      showToast("EXR export failed: " + e.message, "error");
    }
  }

  // Re-encode a resolved output (base64/data-URL or same-origin /file= URL)
  // into a Blob of the requested format via an offscreen canvas. Used by the
  // native "Save As…" file-picker path, which writes bytes client-side and
  // therefore can't lean on the backend encoder. Note: canvas re-encode
  // drops embedded metadata — the backend menu items keep metadata.
  function _encodeOutputBlob(src, fmt) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext("2d");
          if (fmt === "jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); }
          ctx.drawImage(img, 0, 0);
          const mime = fmt === "jpeg" ? "image/jpeg" : (fmt === "webp" ? "image/webp" : "image/png");
          // Quality by the REQUESTED fmt (the picker can differ from the active
          // generation format). Browser toBlob has no chroma-subsampling control,
          // so this JPEG path cannot guarantee 4:4:4 (documented limitation).
          const quality = getOutputQualityForFormat(fmt);
          const q = quality == null ? undefined : quality / 100;
          c.toBlob((b) => resolve(b), mime, q);
        } catch (e) { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  // Native "Save As…" via the File System Access API (Chromium). Returns
  // true when handled (including user-cancel), false when unsupported or
  // failed so the caller can fall back to the backend/download flow.
  const _extForFmt = (f) => (f === "jpeg" ? "jpg" : f);
  const _mimeForFmt = (f) => (f === "jpeg" ? "image/jpeg" : (f === "webp" ? "image/webp" : "image/png"));
  const _fmtFromName = (name) => {
    const ext = (String(name).split(".").pop() || "").toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "jpeg";
    if (ext === "webp") return "webp";
    return "png";
  };
  // Decode a same-format data URL straight to a Blob — no canvas re-encode,
  // so embedded metadata (prompt/seed/settings) is preserved. Used when the
  // chosen Save As format matches the source format.
  function _dataUrlToBlob(dataUrl) {
    try {
      const [head, b64] = dataUrl.split(",");
      const mime = (head.match(/data:([^;]+)/) || [])[1] || "application/octet-stream";
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    } catch { return null; }
  }

  // Save As… — browser-side only. Hands the image bytes to the browser so it
  // saves to the USER's machine; the backend never receives a destination
  // path. (Server-side "Save As to an arbitrary backend path" was removed for
  // security — see /studio/save_image, which now rejects save_token/full_path.)
  // Uses the File System Access API where available (Chromium: a real
  // name/location/format picker) and falls back to a named download
  // (Firefox/Safari, where the browser's own "ask where to save" setting
  // governs any prompt). This saves the image only — Studio metadata/sidecars
  // and Gallery linking come from "Save" and "Save to Gallery".
  async function _saveAsNative(idx = State.selectedOutputIdx) {
    const imgSrc = await _resolveOutputAsB64(idx);
    if (!imgSrc) { showToast("No image to save", "info"); return; }
    const srcMime = (imgSrc.match(/^data:([^;]+)/) || [])[1] || "image/png";
    const srcFmt = srcMime === "image/jpeg" ? "jpeg" : (srcMime === "image/webp" ? "webp" : "png");
    const defFmt = State.saveFormat || srcFmt || "png";
    const _saveEntry = State.sessionEntries[idx] || {};
    const stem = (_saveEntry.filename || `studio_${Date.now()}`).replace(/\.[^.]+$/, "");

    // Reuse the source bytes (keeps embedded metadata) when no format change
    // is needed; otherwise re-encode via an offscreen canvas.
    const _bytesFor = async (fmt) =>
      (fmt === srcFmt) ? _dataUrlToBlob(imgSrc) : await _encodeOutputBlob(imgSrc, fmt);

    // 1) Browser File System Access API (Chromium + secure context).
    if (typeof window.showSaveFilePicker === "function") {
      const order = [defFmt, ...["png", "jpeg", "webp"].filter(f => f !== defFmt)];
      const types = order.map(f => ({
        description: f.toUpperCase() + " image",
        accept: { [_mimeForFmt(f)]: ["." + _extForFmt(f)] },
      }));
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: stem + "." + _extForFmt(defFmt), types });
        const fmt = _fmtFromName(handle.name);
        const blob = await _bytesFor(fmt);
        if (!blob) { showToast("Could not encode image", "error"); return; }
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        showToast("Saved " + handle.name, "success");
      } catch (err) {
        if (err && err.name === "AbortError") return; // user cancelled — no toast
        console.warn("[Studio] Save As (native) failed:", err);
        showToast("Save As failed: " + (err?.message || err), "error");
      }
      return;
    }

    // 2) Fallback — browser download with a suggested name (the browser's
    //    own "ask where to save" setting governs any location prompt).
    const blob = await _bytesFor(defFmt);
    if (!blob) { showToast("Could not encode image", "error"); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = stem + "." + _extForFmt(defFmt);
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
    showToast("Saved to your browser downloads", "info");
  }

  // Gallery save — anchor a floating popover off the icon button so we
  // can offer "Save to Gallery" (drops in the watched outputs root) in
  // addition to the format-specific download targets.
  async function _saveSelectedOutput(fmt, toGallery) {
    // Saved /file= URL takes precedence over the cached base64 — see
    // _pickOutputSource. /studio/save_image needs a base64 string, so
    // resolve via _resolveOutputAsB64 which fetches the file fresh when
    // the source is a URL.
    const imgSrc = await _resolveOutputAsB64(State.selectedOutputIdx);
    if (!imgSrc) return;
    const _selEntry = State.sessionEntries[State.selectedOutputIdx] || {};
    const infotext = State.embedMetadata
      ? (_selEntry.infotext || "")
      : "";
    // toGallery + a configured "Save to Gallery folder" (server-side absolute
    // path) routes the write there. Without a configured folder we preserve
    // the legacy behavior: gallery → output/studio/ (the watched root),
    // downloads → output/studio/downloads/. Hoisted so the catch can tell a
    // Gallery-destination failure apart from a plain save failure.
    const galleryDir = toGallery ? (State.galleryFolder || "").trim() : "";
    try {
      const origName = _selEntry.filename || null;
      const result = await API.saveImage({
        image_b64: imgSrc,
        format: fmt,
        quality: getOutputQualityForFormat(fmt) ?? OUTPUT_QUALITY_DEFAULTS.jpeg,
        metadata: infotext || null,
        subfolder: toGallery ? "" : "downloads",
        dest_dir: galleryDir || null,
        filename: origName,
      });
      if (result.ok) {
        const base = toGallery
          ? `Saved to Gallery → ${result.filename}`
          : `Saved ${result.filename}`;
        showToast(result.notice ? `${base} (${result.notice})` : base, "success");
      } else {
        showToast(result.error || "Save failed", "error");
      }
    } catch (e) {
      console.error("[Studio] Save failed:", e);
      // A misconfigured "Save to Gallery folder" must surface a clear error,
      // not silently divert to the browser's Downloads — that would defeat
      // the user's chosen destination. Show the backend message instead.
      if (galleryDir) {
        showToast("Save to Gallery failed: " + e.message, "error");
        return;
      }
      // Otherwise (default save) fall back to a client-side download so the
      // user doesn't lose the image (parity with the canvas save path).
      try {
        const a = document.createElement("a");
        a.href = imgSrc;
        a.download = (_selEntry.filename || `studio_${Date.now()}`)
          .replace(/\.[^.]+$/, "") + "." + (fmt === "jpeg" ? "jpg" : fmt);
        document.body.appendChild(a); a.click();
        setTimeout(() => document.body.removeChild(a), 100);
        showToast("Saved locally (server save failed: " + e.message + ")", "info");
      } catch (_) {
        showToast("Save failed: " + e.message, "error");
      }
    }
  }

  // Secondary "▾" menu beside Save As… — the destinations that aren't a
  // plain file (Gallery is an internal target; EXR is a niche float export).
  // Save As… itself opens the OS save dialog directly; it isn't in here.
  function _showOutputSaveMenu(anchor) {
    const existing = document.getElementById("outputSaveMenu");
    if (existing) { existing.remove(); return; }

    // EXR label tracks whether the selected slot has a float sidecar — so
    // users know whether they're getting true HDR data or a uint8 → EXR
    // conversion.
    const _idx = State.selectedOutputIdx;
    const _hasFloat = !!State.sessionEntries[_idx]?.floatPath;
    const _exrLabel = _hasFloat ? "Export EXR (High Precision)" : "Export EXR (Standard)";
    const _fmt = State.saveFormat || "png";

    const items = [
      { label: "Save to Gallery", fn: () => _saveSelectedOutput(_fmt, true) },
      { label: _exrLabel,         fn: () => _exportEXR(_idx, false) },
    ];

    const menu = document.createElement("div");
    menu.id = "outputSaveMenu";
    menu.className = "output-save-menu";
    for (const it of items) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "output-save-menu-item";
      row.textContent = it.label;
      row.addEventListener("click", () => { menu.remove(); it.fn(); });
      menu.appendChild(row);
    }
    document.body.appendChild(menu);

    // Anchor below the icon, right-aligned so the popover doesn't
    // shoot off-screen on a narrow sidebar.
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    const top = r.bottom + 4;
    menu.style.left = left + "px";
    menu.style.top = top + "px";

    const dismiss = (ev) => {
      if (ev.type === "keydown" && ev.key !== "Escape") return;
      if (ev.type === "click" && (menu.contains(ev.target) || anchor.contains(ev.target))) return;
      menu.remove();
      document.removeEventListener("click", dismiss, true);
      document.removeEventListener("keydown", dismiss, true);
    };
    setTimeout(() => {
      document.addEventListener("click", dismiss, true);
      document.addEventListener("keydown", dismiss, true);
    }, 0);
  }

  // Save — one click, no prompt. Uses the default output format + folder
  // from Settings (respects State.saveFormat). Save As… covers everything
  // else (format / location / Gallery).
  document.getElementById("outputSave")?.addEventListener("click", () => {
    _saveSelectedOutput(State.saveFormat || "png", false);
  });

  // Save As… — open the OS native save dialog (name / location / format),
  // just like any desktop app.
  document.getElementById("outputSaveAs")?.addEventListener("click", () => {
    _saveAsNative();
  });

  // ▾ — secondary destinations (Save to Gallery, Export EXR).
  document.getElementById("outputSaveMore")?.addEventListener("click", (e) => {
    _showOutputSaveMenu(e.currentTarget);
  });

  // Seed buttons
  document.getElementById("seedRandom")?.addEventListener("click", () => {
    document.getElementById("paramSeed").value = "-1";
  });
  document.getElementById("seedRecycle")?.addEventListener("click", () => {
    if (State.lastSeed > 0) {
      document.getElementById("paramSeed").value = State.lastSeed;
    } else if (State.lastResult?.seed > 0) {
      document.getElementById("paramSeed").value = State.lastResult.seed;
    }
  });

  // Extra seed (variation) toggle
  document.getElementById("checkExtra")?.addEventListener("change", (e) => {
    const section = document.getElementById("extraSeedSection");
    if (section) section.style.display = e.target.checked ? "" : "none";
  });
  document.getElementById("varSeedRandom")?.addEventListener("click", () => {
    document.getElementById("paramVarSeed").value = "-1";
  });
  document.getElementById("varSeedRecycle")?.addEventListener("click", () => {
    // `State.lastSeed` FIRST, exactly as #seedRecycle does above.
    //
    // AR5.2 wired the resolved seed into `State.lastSeed` on delivery and said
    // both Recycle buttons were fixed. Only one was: this handler read
    // `State.lastResult` alone, and that is assigned at app.js:3172 -- below
    // the lifecycle `return` -- so it is never set on any real install and
    // this button stayed dead. The `lastResult` arm is kept for the legacy
    // path, which still sets it.
    const seed = State.lastSeed > 0 ? State.lastSeed : State.lastResult?.seed;
    if (seed > 0) {
      document.getElementById("paramVarSeed").value = seed;
    }
  });
  // Variation strength slider ↔ number input sync
  document.getElementById("paramVarStrength")?.addEventListener("input", (e) => {
    const valEl = document.getElementById("paramVarStrengthVal");
    if (valEl) valEl.value = e.target.value;
  });
  document.getElementById("paramVarStrengthVal")?.addEventListener("change", (e) => {
    const slider = document.getElementById("paramVarStrength");
    if (slider) slider.value = Math.max(0, Math.min(1, parseFloat(e.target.value) || 0));
    e.target.value = slider?.value || "0";
  });

  // ─── Shared model-component load helper ───────────────────────────────
  // Single source of truth for switching the loaded checkpoint + its
  // companion components (VAE, external Text Encoder). All entry points
  // (paramModel change, paramTextEncoder change, pending-switch flush
  // after generation, workflow apply) funnel through here so the UI
  // dropdowns and Forge's loading state can never desync.
  //
  // The TE row visibility and value are driven entirely from the current
  // model's `check_model_te` result. When the model doesn't need an
  // external TE, the row is hidden and paramTextEncoder is forced to
  // "None" — that ensures the next POST /studio/load_model rebuilds
  // additional_modules without any leftover Anima/Cosmos TE entry.
  //
  // `reason` controls per-model TE memory behavior:
  //   "model-change"     — user picked a new checkpoint; restore from
  //                        per-model TE memory if available.
  //   "te-change"        — user picked a TE explicitly; keep it as-is
  //                        and persist it to per-model memory.
  //   "workflow-apply"   — workflow already wrote paramTextEncoder; keep
  //                        the workflow's value, do NOT restore from
  //                        memory (memory would clobber the workflow).
  //   "session-restore"  — defaults/session already wrote paramTextEncoder;
  //                        keep the saved value, do NOT restore from memory
  //                        (same as workflow-apply, used by the boot sync).
  //   "generation-preflight" — Generate detected the backend didn't match
  //                        the UI selection; load the UI's components as-is
  //                        before generating. Keeps the explicit value.
  //   "post-generation"  — pending switch flushed after a generation;
  //                        same restore semantics as "model-change".
  // Returns true when the backend reports a successful load, false on any
  // failure or when the switch was deferred. Most callers ignore the
  // result; the generation preflight relies on it to abort cleanly.
  // Wait for the lifecycle host to answer, if this page has one.
  //
  // The check below decides between the lifecycle contract (no explicit load;
  // generation reconciles) and the legacy POST by asking
  // `StudioModelControls.lifecycleAvailable()`. That flag starts FALSE and is
  // only affirmed after the first `/api/model/state` reply lands -- which is
  // deliberate, so a Generate click can never route to a coordinator this host
  // has not proven it has.
  //
  // At boot, two separate paths reach this function before that first reply:
  // the 250 ms component-restore timer, and the `change` event that
  // `restorePreference` dispatches on `#paramModel` when it re-applies the
  // remembered checkpoint (studio-model-controls.js, dispatched on purpose so
  // "the rest of the page reacts exactly as it would to a real choice"). Both
  // won the race. The guard then read "no lifecycle host", the legacy
  // POST /studio/load_model went out, the route refused it, and the owner got
  // a red "Model load failed: The selected mock model is unavailable." toast
  // on every single launch of a product that was working correctly.
  // Reproduced on 3 of 3 fresh loads; see
  // Evidence/ar8.3-browser-baseline/findings.md.
  //
  // The wait lives HERE rather than at either caller because this function is
  // the single funnel every entry point already goes through, and fixing one
  // caller demonstrably left the other one firing.
  //
  // A page with no lifecycle module does not wait at all and keeps the legacy
  // path it needs. A module that never answers falls through after the bound
  // and also keeps the legacy path. The wait fixes the race; it does not
  // change which contract a host gets.
  function _awaitLifecycleAnswer(timeoutMs = 4000) {
    const lifecycle = window.StudioModelControls;
    if (!lifecycle || typeof lifecycle.lifecycleAvailable !== "function") {
      return Promise.resolve();
    }
    if (lifecycle.lifecycleAvailable()) return Promise.resolve();
    return new Promise(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        document.removeEventListener("studio:model-state-changed", check);
        clearInterval(poll);
        clearTimeout(bound);
        resolve();
      };
      const check = () => { if (lifecycle.lifecycleAvailable()) finish(); };
      document.addEventListener("studio:model-state-changed", check);
      // Polled as well as evented. `announceLifecycle()` only dispatches when
      // the reported state CHANGES, so a host whose first reply matches the
      // already-announced state emits nothing, and an event-only wait would
      // sit here until the bound expired.
      const poll = setInterval(check, 100);
      const bound = setTimeout(finish, timeoutMs);
    });
  }

  async function loadSelectedModelComponents(reason = "model-change") {
    // Before reading the selection, not after: the answer decides whether this
    // function does anything at all, and the wait can span a fresh pick.
    await _awaitLifecycleAnswer();

    const modelSelect = document.getElementById("paramModel");
    const title = modelSelect?.value;
    if (!title) return false;

    // Which host this is decides only ONE thing here -- whether the legacy
    // load at the bottom runs. It used to decide whether any of this function
    // ran at all; the reasoning for that, and what it cost, is with the return
    // it belongs to, further down.
    const lifecycle = window.StudioModelControls;
    const onLifecycle = !!(
      lifecycle && lifecycle.lifecycleAvailable && lifecycle.lifecycleAvailable()
    );

    // AR8.13. The `return true` used to sit HERE, above everything below it,
    // and everything below it is the model PANEL rather than a model load:
    // which Text Encoder the dropdown shows, whether its row is visible at
    // all, which VAE is selected, and which controls this architecture
    // supports. None of that loads anything. All of it was unreachable on
    // every Studio install, because every Studio install is a lifecycle host.
    //
    // What that cost, in a live page: pick a Cosmos checkpoint, then pick an
    // SDXL one, and `State._currentModelArch` stays "cosmos" -- so Clip Skip
    // stays hidden for a model that has CLIP, and the mirror case leaves it
    // VISIBLE and inert on a model that has none. The Text Encoder row keeps
    // the previous model's answer, and per-model component memory is never
    // written on a change.
    //
    // The same shape as the below-the-return sweep, one function further out:
    // an early return placed for the load turned out to be placed in front of
    // the panel as well.

    // Queue when generation is in flight -- ONLY where the work below actually
    // reloads. `forge_model_reload()` would destroy shared.sd_model out from
    // under process_images(), which is what this guard is for; a lifecycle
    // host reloads nothing here, so there is nothing to queue and no reason to
    // leave the panel describing a model the owner has already moved off.
    // The post-generation flush re-enters this helper with reason
    // "post-generation".
    if (!onLifecycle && State.generating && reason !== "post-generation") {
      State._pendingModelSwitch = title;
      showToast(
        I18N.t("toast.modelSwitchPending", "Model will switch after generation completes"),
        "info",
      );
      return false;
    }

    const teSelect = document.getElementById("paramTextEncoder");

    // Resolve TE and VAE through the shared architecture-aware helpers.
    // They handle row visibility, memory restore, and the no-external-TE
    // bundled case (forces value to "None" so additional_modules
    // doesn't leak the prior arch's TE into load_model). Both previous
    // values are captured BEFORE either restore runs; the final dropdown
    // values are read AFTER both restores so the backend receives exactly
    // what the UI shows — not the previous model's VAE.
    const previousArch = State._currentModelArch || null;
    const teBeforeRestore = teSelect?.value || "None";
    const vaeBeforeRestore = document.getElementById("paramVAE")?.value || "Automatic";
    const check = await restoreTextEncoderForModel(title, reason, {
      preferredTE: teBeforeRestore,
      previousArch,
    });
    await restoreVAEForModel(title, reason, {
      preferredVAE: vaeBeforeRestore,
      previousArch,
      check,
    });
    State._currentModelArch = check.arch || "unknown"; _refreshTokenCountSoon();
    _applyArchRules(State._currentModelArch);

    const textEncoder = teSelect?.value || "None";
    const vaeVal = document.getElementById("paramVAE")?.value;

    // Persist per-model TE memory when the user explicitly picked one.
    if (reason === "te-change" && textEncoder !== "None") {
      rememberExternalTE(title, State._currentModelArch, textEncoder);
    }

    // On a lifecycle host there is NO explicit load, by contract:
    //
    //   selecting a dropdown updates desired state without loading, and
    //   generation reconciles desired against resident
    //
    // Everything below POSTs the legacy `/studio/load_model`, which is keyed
    // by a checkpoint TITLE. `paramModel` has carried an opaque catalogue id
    // since P0.2, so the lookup cannot match and the route answers not-ok --
    // and the caller raises a red "Model load failed" toast. Every model
    // change therefore reported a failure while the NEXT generation succeeded,
    // because the lifecycle reconciles the selection on its own. The owner saw
    // a broken product doing the right thing.
    //
    // Reported true rather than false: nothing failed, and the generation
    // preflight aborts on a false. There is simply nothing to load, which is
    // the point of retiring the Load step.
    if (onLifecycle) {
      return true;
    }

    // Build the load body. Send text_encoder explicitly even when "None"
    // so the backend knows to drop any prior external TE.
    const loadBody = { title, text_encoder: textEncoder };
    if (vaeVal && vaeVal !== "Automatic" && vaeVal !== "None") {
      loadBody.vae = vaeVal;
    }

    const btn = document.getElementById("genBtn");
    const fill = document.getElementById("progressFill");
    if (btn) {
      btn.textContent = _i18n("toast.model.loading", "Loading model...");
      btn.classList.add("generating");
    }
    if (fill) { fill.style.width = "100%"; fill.classList.add("indeterminate"); }
    StatusBar.setStatus("loading");

    let loadedOk = false;
    try {
      const r = await fetch(API.base + "/studio/load_model", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(loadBody),
      });
      const data = await r.json();
      if (r.ok && data.ok) {
        loadedOk = true;
        StatusBar.setModel(data.loaded.split("[")[0].trim());
        showToast(
          _i18n("toast.model.loaded", "Model loaded: " + data.loaded, { name: data.loaded }),
          "success",
        );
      } else {
        console.error("[Studio] Model load failed:", data);
        showToast(
          _i18n(
            "toast.model.loadFailed",
            "Model load failed: " + (data.error || r.status),
            { error: data.error || r.status },
          ),
          "error",
        );
      }
    } catch (err) {
      console.error("[Studio] Model load error:", err);
      showToast(
        _i18n("toast.model.loadError", "Model load error: " + err.message, { error: err.message }),
        "error",
      );
    }

    if (btn) {
      btn.textContent = (window.I18N && window.I18N.t)
        ? window.I18N.t("actions.generate", "Generate")
        : "Generate";
      btn.classList.remove("generating");
    }
    if (fill) { fill.style.width = "0%"; fill.classList.remove("indeterminate"); }
    StatusBar.setStatus("ready");
    return loadedOk;
  }
  window.loadSelectedModelComponents = loadSelectedModelComponents;

  // Model change in settings
  document.getElementById("paramModel")?.addEventListener("change", async () => {
    await loadSelectedModelComponents("model-change");
  });

  // VAE change in settings
  document.getElementById("paramVAE")?.addEventListener("change", async (e) => {
    const name = e.target.value;
    if (!name) return;
    // If a generation is in flight, queue the switch and apply after it
    // completes. forge_model_reload() mid-pipeline would destroy
    // shared.sd_model out from under process_images().
    if (State.generating) {
      State._pendingVAESwitch = name;
      showToast(I18N.t("toast.vaeSwitchPending", "VAE will switch after generation completes"), "info");
      return;
    }
    showToast(I18N.t("toast.switchingVae", "Switching VAE..."), "info");
    try {
      const r = await fetch(API.base + "/studio/load_vae", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await r.json();
      if (r.ok && data.ok) {
        showToast("VAE: " + data.loaded, "success");
        // Persist per-model VAE memory only after the backend confirmed
        // the load. Automatic/None record the explicit opt-out sentinel;
        // a queued switch lands here when its change event re-dispatches
        // after generation, so queued picks are remembered on dispatch.
        const title = document.getElementById("paramModel")?.value || "";
        const arch = State._currentModelArch || null;
        if (name === "Automatic" || name === "None") {
          rememberVAE(title, arch, null);
        } else {
          rememberVAE(title, arch, name);
        }
      } else {
        console.error("[Studio] VAE load failed:", data);
        showToast(_i18n("toast.vae.loadFailed", "VAE load failed: " + (data.error || r.status), { error: data.error || r.status }), "error");
      }
    } catch (err) {
      console.error("[Studio] VAE load error:", err);
      showToast(_i18n("toast.vae.loadError", "VAE load error: " + err.message, { error: err.message }), "error");
    }
  });

  // Text Encoder change — reload the current model with the chosen TE.
  // Setting TE to "None" still triggers a reload so the backend rebuilds
  // additional_modules without any stale external TE entry. Per-model
  // memory is persisted inside loadSelectedModelComponents("te-change").
  document.getElementById("paramTextEncoder")?.addEventListener("change", async () => {
    const title = document.getElementById("paramModel")?.value;
    if (!title) return;
    await loadSelectedModelComponents("te-change");
  });

  // Toggle tracks — generic CSS toggle
  document.querySelectorAll(".toggle-track").forEach(t => {
    t.addEventListener("click", () => t.classList.toggle("on"));
  });

  // Always-show-all-parameters escape hatch for the arch rules. This
  // listener registers after the generic toggle above so it reads the
  // post-flip state. Boot sync runs here too (arch resolves async on
  // model checks; unknown fails open until then).
  {
    const archToggle = document.getElementById("toggleArchShowAll");
    if (_archShowAll()) archToggle?.classList.add("on");
    archToggle?.addEventListener("click", () => {
      const on = archToggle.classList.contains("on");
      const ui = _readPanelUi();
      ui.arch_show_all = on;
      window.Prefs?.set("panel_ui", ui);
      _applyArchRules(State._currentModelArch || "unknown");
    });
    _applyArchRules(State._currentModelArch || "unknown");
  }

  // ===== REFRESH BUTTONS =====
  document.getElementById("refreshModelsBtn")?.addEventListener("click", async () => {
    showToast(I18N.t("toast.refreshingModels", "Refreshing models..."), "info");
    // Stash the current model's TE+VAE into component memory before the
    // rebuild so populateDropdowns can restore them (populateDropdowns
    // also stashes, but doing it here too ensures the selection survives
    // even if populateDropdowns runs in parallel with the list fetches).
    const _curModel = document.getElementById("paramModel")?.value || "";
    const _curTE = document.getElementById("paramTextEncoder")?.value || "None";
    const _curVAE = document.getElementById("paramVAE")?.value || "Automatic";
    if (_curModel && (_curTE !== "None"
        || (_curVAE !== "Automatic" && _curVAE !== "None"))) {
      try {
        const c = await checkModelTE(_curModel);
        if (_curTE !== "None") rememberExternalTE(_curModel, c.arch, _curTE);
        if (_curVAE !== "Automatic" && _curVAE !== "None") {
          rememberVAE(_curModel, c.arch, _curVAE);
        }
      } catch (_) { /* ignore */ }
    }
    try {
      await API.refreshModels();
      await populateDropdowns();
      showToast(I18N.t("toast.modelsRefreshed", "Models refreshed"), "success");
    } catch (e) {
      showToast(I18N.t("toast.refreshFailed", "Refresh failed: {error}", {error: e.message}), "error");
    }
  });

  document.getElementById("refreshVAEBtn")?.addEventListener("click", async () => {
    showToast(I18N.t("toast.refreshingVaes", "Refreshing VAEs..."), "info");
    try {
      // Rescan before re-reading. This said "Refreshing VAEs..." and then
      // fetched /studio/vaes, which projects the CACHED catalogue -- so a VAE
      // added to a configured root since launch stayed invisible no matter how
      // many times the owner pressed it. `/studio/refresh_models` re-enumerates
      // every role, which is what makes the fetch below tell the truth.
      await API.post("/studio/refresh_models", {});
      const vaeSelect = document.getElementById("paramVAE");
      const current = vaeSelect?.value || "Automatic";
      const currentModel = document.getElementById("paramModel")?.value || "";
      // Stash the concrete current pick so the restore below (and future
      // populates) can recover it from component memory.
      if (currentModel && current !== "Automatic" && current !== "None") {
        try {
          const c = await checkModelTE(currentModel);
          rememberVAE(currentModel, c.arch, current);
        } catch (_) { /* ignore */ }
      }
      const vaes = await fetch(API.base + "/studio/vaes").then(r => r.json());
      if (vaeSelect) {
        vaeSelect.innerHTML = vaes.map(v =>
          `<option value="${_escapeHtml(v.model_id || v.name)}">${_escapeHtml(v.name)}</option>`
        ).join("");
        // Funnel restore through the arch-aware helper so a deleted VAE
        // falls back to Automatic (with toast) instead of staying selected
        // as a phantom now-invalid option.
        if (currentModel) {
          await restoreVAEForModel(currentModel, "model-change", {
            preferredVAE: current,
            previousArch: State._currentModelArch || null,
          });
        } else if (_optionExists(vaeSelect, current)) {
          vaeSelect.value = current;
        }
        _syncSelectUI(vaeSelect);
      }
      showToast(`VAEs refreshed (${vaes.length} found)`, "success");
    } catch (e) {
      showToast(I18N.t("toast.vaeRefreshFailed", "VAE refresh failed: {error}", {error: e.message}), "error");
    }
  });

  document.getElementById("refreshTEBtn")?.addEventListener("click", async () => {
    showToast(_i18n("toast.te.refreshing", "Refreshing text encoders..."), "info");
    try {
      // Same as the VAE button above: re-read without rescanning showed the
      // owner the cached catalogue and called it a refresh.
      await API.post("/studio/refresh_models", {});
      const teList = await fetch(API.base + "/studio/text_encoders").then(r => r.json());
      const teSelect = document.getElementById("paramTextEncoder");
      const current = teSelect?.value || "None";
      if (teSelect) {
        // Tolerates both the historical bare-string payload and the catalogue
        // objects, so a host without configured roots is unaffected.
        teSelect.innerHTML = '<option value="None">None (bundled)</option>' +
          teList.map(te => {
            const name = typeof te === "string" ? te : te.name;
            const value = typeof te === "string" ? te : (te.model_id || te.name);
            return `<option value="${_escapeHtml(value)}">${_escapeHtml(name)}</option>`;
          }).join("");
      }
      State._textEncoderList = teList;
      // Funnel restore through the arch-aware helper so a missing TE
      // falls back to "None" (with toast) instead of staying selected
      // as a now-invalid option.
      const currentModel = document.getElementById("paramModel")?.value || "";
      if (currentModel) {
        const check = await restoreTextEncoderForModel(currentModel, "model-change", {
          preferredTE: current,
          previousArch: State._currentModelArch || null,
        });
        State._currentModelArch = check.arch || "unknown"; _refreshTokenCountSoon();
        _applyArchRules(State._currentModelArch);
      } else if (teSelect && _optionExists(teSelect, current)) {
        teSelect.value = current;
      }
      showToast(`Text encoders refreshed (${teList.length} found)`, "success");
    } catch (e) {
      showToast("TE refresh failed: " + e.message, "error");
    }
  });

  // ===== SETTINGS TOGGLE WIRING =====

  // Show grid → toggle canvas-drawn grid overlay
  document.getElementById("toggleGrid")?.addEventListener("click", () => {
    const on = document.getElementById("toggleGrid")?.classList.contains("on") ?? true;
    if (window.StudioCore) {
      window.StudioCore.state.showGrid = on;
      if (window.StudioUI) window.StudioUI.redraw();
    }
  });

  // SR1-5. Mouse strokes press at medium strength (owner, V2 sign-off round
  // 1: "Can we not make it a setting users can change?"). On: the approved
  // study's p = 0.5; off: a full press. Registered after the generic toggle,
  // so it reads the post-flip state.
  const _syncMousePress = () => {
    const on = document.getElementById("toggleMousePress")?.classList.contains("on") ?? true;
    if (window.StudioCore) window.StudioCore.state.mousePress = on ? 0.5 : 1;
  };
  document.getElementById("toggleMousePress")?.addEventListener("click", _syncMousePress);

  // Pen pressure — context bar button with Size/Opacity sub-toggles
  const _pressureBtn = document.getElementById("pressureBtn");
  const _pressureSizeBtn = document.getElementById("pressureSizeBtn");
  const _pressureOpacityBtn = document.getElementById("pressureOpacityBtn");

  function _syncPressureState() {
    const on = window.StudioCore?.state.tool !== "mask" && (_pressureBtn?.classList.contains("active") ?? false);
    const sizeOn = _pressureSizeBtn?.classList.contains("active") ?? false;
    const opacityOn = _pressureOpacityBtn?.classList.contains("active") ?? false;
    if (window.StudioCore) {
      window.StudioCore.state.pressureSensitivity = on;
      if (!on) {
        window.StudioCore.state.pressureAffects = "none";
      } else if (sizeOn && opacityOn) {
        window.StudioCore.state.pressureAffects = "both";
      } else if (sizeOn) {
        window.StudioCore.state.pressureAffects = "size";
      } else if (opacityOn) {
        window.StudioCore.state.pressureAffects = "opacity";
      } else {
        window.StudioCore.state.pressureAffects = "none";
      }
    }
    // Show/hide sub-buttons
    if (_pressureSizeBtn) _pressureSizeBtn.style.display = on ? "" : "none";
    if (_pressureOpacityBtn) _pressureOpacityBtn.style.display = on ? "" : "none";
  }

  _pressureBtn?.addEventListener("click", () => {
    _pressureBtn.classList.toggle("active");
    // If turning on and neither sub is active, default to both
    if (_pressureBtn.classList.contains("active")) {
      if (!_pressureSizeBtn?.classList.contains("active") && !_pressureOpacityBtn?.classList.contains("active")) {
        _pressureSizeBtn?.classList.add("active");
        _pressureOpacityBtn?.classList.add("active");
      }
    }
    _syncPressureState();
  });
  _pressureSizeBtn?.addEventListener("click", () => {
    _pressureSizeBtn.classList.toggle("active");
    _syncPressureState();
  });
  _pressureOpacityBtn?.addEventListener("click", () => {
    _pressureOpacityBtn.classList.toggle("active");
    _syncPressureState();
  });

  // Save outputs → gate auto-save in generation flow
  document.getElementById("toggleSaveOutputs")?.addEventListener("click", () => {
    State.saveOutputs = document.getElementById("toggleSaveOutputs")?.classList.contains("on") ?? true;
  });

  // Session history size (WP-L2) — clamped 8–200, persisted, applied
  // immediately (lowering the limit evicts the overflow right away).
  {
    const limitInput = document.getElementById("settingSessionLimit");
    if (limitInput) {
      limitInput.value = _sessionLimit();
      limitInput.addEventListener("change", () => {
        const v = Math.max(8, Math.min(200, parseInt(limitInput.value, 10) || 50));
        limitInput.value = v;
        window.Prefs?.set("session_limit", v);
        _applySessionLimit();
        renderOutputGallery();
      });
    }
  }
  // Clear session — Settings button + session strip header button (deck)
  // + the panel's output gallery header (Classic without the strip)
  document.getElementById("clearSessionBtn")?.addEventListener("click", _clearSession);
  document.getElementById("sessionStripClear")?.addEventListener("click", _clearSession);
  document.getElementById("outputClear")?.addEventListener("click", _clearSession);

  // Live preview → gate preview thumbnail during generation
  document.getElementById("toggleLivePreview")?.addEventListener("click", () => {
    State.livePreview = document.getElementById("toggleLivePreview")?.classList.contains("on") ?? true;
    if (!State.livePreview) {
      const wrap = document.getElementById("canvasPreviewWrap");
      if (wrap) wrap.style.display = "none";
    }
    // Update backend preview demand so it can stop/resume decoding.
    if (window.Progress) window.Progress.sendPreviewConfig();
  });

  // BM1. Generate mode, Queue or Batch: a server preference, applied at once
  // (the Batch controls appear or go) and read again at every Generate.
  {
    const modeSelect = document.getElementById("settingGenerationMode");
    if (modeSelect) {
      modeSelect.value = _generationMode();
      modeSelect.addEventListener("change", () => {
        window.Prefs?.set("generation_mode", modeSelect.value === "batch" ? "batch" : "queue");
        _applyGenerationMode();
      });
    }
    _applyGenerationMode();
  }

  // Live preview quality mode (auto/fast/legacy) — a machine display preference,
  // persisted in localStorage. Restore the saved value, then push changes to the
  // backend decode path.
  const _lpqSelect = document.getElementById("settingLivePreviewQuality");
  if (_lpqSelect) {
    try {
      const saved = localStorage.getItem("studio-live-preview-quality");
      if (saved && ["auto", "fast", "legacy"].includes(saved)) {
        State.livePreviewQuality = saved;
        _lpqSelect.value = saved;
      }
    } catch (_) {}
    _lpqSelect.addEventListener("change", () => {
      const v = _lpqSelect.value;
      State.livePreviewQuality = ["auto", "fast", "legacy"].includes(v) ? v : "auto";
      try { localStorage.setItem("studio-live-preview-quality", State.livePreviewQuality); } catch (_) {}
      if (window.Progress) window.Progress.sendPreviewConfig();
    });
  }

  // Embed metadata in PNG
  document.getElementById("toggleMetadata")?.addEventListener("click", () => {
    const el = document.getElementById("toggleMetadata");
    State.embedMetadata = el?.classList.contains("on") ?? true;
  });

  // ===== Studio-native dynamic prompt expansion =====
  // The toggle's enabled state is sent per-generation. The wildcard
  // folder mode/path is server-side state we sync on startup and on
  // explicit Set/Reset clicks. We never POST the folder text on every
  // keystroke — only on Set, to avoid round-tripping arbitrary input.
  const _dynPromptsToggle = document.getElementById("toggleStudioDynPrompts");
  const _dynFolderInput = document.getElementById("dynPromptsFolderInput");
  const _dynFolderDisplay = document.getElementById("dynPromptsFolderDisplay");
  const _dynFolderBrowse = document.getElementById("dynPromptsFolderBrowse");
  const _dynFolderSet = document.getElementById("dynPromptsFolderSet");
  const _dynFolderReset = document.getElementById("dynPromptsFolderReset");
  const _dynFolderManualRow = document.getElementById("dynPromptsFolderManualRow");
  const _dynDpNote = document.getElementById("dynPromptsDpNote");

  function _renderDynPromptsConfig(cfg) {
    if (!cfg) return;
    if (_dynFolderDisplay) {
      if (cfg.wildcard_folder_mode === "custom" && cfg.wildcard_folder_display) {
        _dynFolderDisplay.textContent = `custom: ${cfg.wildcard_folder_display}`;
        _dynFolderDisplay.title = cfg.wildcard_folder || "";
      } else {
        _dynFolderDisplay.textContent = "Default folders";
        _dynFolderDisplay.title = "";
      }
    }
    if (_dynFolderInput) {
      _dynFolderInput.value = cfg.wildcard_folder || "";
    }
    if (typeof cfg.studio_dynamic_prompts_enabled === "boolean" && _dynPromptsToggle) {
      // Only adjust if the server has a different stored state — preserves
      // the user's most-recent click after a defaults restore.
      _dynPromptsToggle.classList.toggle("on", cfg.studio_dynamic_prompts_enabled);
    }
  }

  function _loadDynPromptsConfig() {
    return API.dynPromptsConfig().then(cfg => {
      _renderDynPromptsConfig(cfg);
      return cfg;
    }).catch(() => null);
  }

  function _showDpNote(present) {
    if (_dynDpNote) _dynDpNote.style.display = present ? "" : "none";
  }

  // Sync toggle state to server config so it persists across reloads
  // and is independent of workflow-defaults state (which would let one
  // saved workflow accidentally re-enable native expansion for users
  // who turned it off globally).
  _dynPromptsToggle?.addEventListener("click", () => {
    const on = _dynPromptsToggle.classList.contains("on");
    API.dynPromptsSetConfig({ studio_dynamic_prompts_enabled: on })
      .catch(() => {/* silent — toggle still works locally for this session */});
  });

  // Notify other modules that the active wildcard root changed so their
  // cached lists/trees match what generation will resolve. Best-effort:
  // each hook is optional and failures are non-fatal.
  function _onWildcardFolderChanged() {
    try { window.TagComplete?.refreshWildcards?.(); } catch (_) {}
    try { window.WildcardBrowser?.refresh?.(); } catch (_) {}
    try { window.LexiconAPI?.refresh?.(); } catch (_) {}
  }

  function _applyPickedFolder(folder) {
    if (!folder) return;  // user cancelled
    return API.dynPromptsSelectFolder(folder).then(resp => {
      _renderDynPromptsConfig(resp);
      _onWildcardFolderChanged();
      if (resp.warning) {
        showToast(resp.warning, "info");
      } else {
        showToast("Wildcard folder saved.", "info");
      }
    }).catch(() => showToast("Failed to save wildcard folder.", "error"));
  }

  _dynFolderBrowse?.addEventListener("click", async () => {
    // FP1. The shared dialog, opened in the folder in use (the manual row's
    // field holds it, default or custom).
    const folder = await _studioPickFolder({ purpose: "wildcards", start: _dynFolderInput?.value });
    if (folder === null) {
      // No dialog on this host — reveal the manual-path row so the owner can
      // still set a folder by pasting.
      if (_dynFolderManualRow) _dynFolderManualRow.style.display = "";
      return;
    }
    _applyPickedFolder(folder);
  });

  _dynFolderSet?.addEventListener("click", () => {
    const folder = (_dynFolderInput?.value || "").trim();
    if (!folder) {
      showToast("Enter a folder path or click Reset.", "info");
      return;
    }
    _applyPickedFolder(folder);
  });

  _dynFolderReset?.addEventListener("click", () => {
    API.dynPromptsSelectFolder("").then(resp => {
      _renderDynPromptsConfig(resp);
      _onWildcardFolderChanged();
      showToast("Wildcard folder reset to default.", "info");
    }).catch(() => showToast("Failed to reset wildcard folder.", "error"));
  });

  // Initial sync — non-blocking; if the API isn't ready yet the UI just
  // shows its defaults until the user interacts.
  _loadDynPromptsConfig();
  API.dynPromptsStatus().then(s => _showDpNote(!!s?.dp_extension_present)).catch(() => {});

  // ===== UX-009: OUTPUT FORMAT SETTINGS =====

  const _fmtSelect = document.getElementById("settingSaveFormat");
  const _fmtJpeg = document.getElementById("fmtJpegOpts");
  const _fmtWebp = document.getElementById("fmtWebpOpts");

  function _syncFormatUI() {
    const fmt = _fmtSelect?.value || "png";
    State.saveFormat = ["png", "jpeg", "webp"].includes(fmt) ? fmt : "png";
    if (_fmtJpeg) _fmtJpeg.style.display = State.saveFormat === "jpeg" ? "" : "none";
    if (_fmtWebp) _fmtWebp.style.display = State.saveFormat === "webp" ? "" : "none";
    // Quality is independent per-format state now; switching format never
    // touches State.jpegQuality / State.webpQuality.
  }

  _fmtSelect?.addEventListener("change", _syncFormatUI);

  // JPEG quality slider
  const _jpegSlider = document.getElementById("settingJpegQuality");
  const _jpegVal = document.getElementById("settingJpegQualityVal");
  _jpegSlider?.addEventListener("input", () => {
    State.jpegQuality = _normalizeOutputQuality(_jpegSlider.value, OUTPUT_QUALITY_DEFAULTS.jpeg);
    if (_jpegVal) _jpegVal.textContent = `${State.jpegQuality}%`;
  });

  // WebP quality slider
  const _webpSlider = document.getElementById("settingWebpQuality");
  const _webpVal = document.getElementById("settingWebpQualityVal");
  _webpSlider?.addEventListener("input", () => {
    State.webpQuality = _normalizeOutputQuality(_webpSlider.value, OUTPUT_QUALITY_DEFAULTS.webp);
    if (_webpVal) _webpVal.textContent = `${State.webpQuality}%`;
  });

  // WebP lossless toggle
  const _webpLossless = document.getElementById("toggleWebpLossless");
  _webpLossless?.addEventListener("click", () => {
    const on = _webpLossless.classList.contains("on");
    State.saveLossless = on;
    const qRow = document.getElementById("webpQualityRow");
    if (qRow) qRow.style.display = on ? "none" : "";
  });

  // ===== Save to Gallery folder =====
  // Folder paths are machine config, not per-image workflow params, so they
  // persist immediately to server-backed preferences (no need to click
  // "Save Defaults"). init() re-applies them on boot, after defaults load.
  // Persisting a folder never trusts it — trust is a separate action.
  const _galFolderInput = document.getElementById("settingGalleryFolder");
  const _syncGalFolder = () => {
    State.galleryFolder = (_galFolderInput?.value || "").trim();
    window.Prefs?.set("gallery_folder", State.galleryFolder);
  };
  _galFolderInput?.addEventListener("input", _syncGalFolder);
  _galFolderInput?.addEventListener("change", _syncGalFolder);
  // Browse — the system's folder dialog (FP1). Manual entry above is always
  // available, and is the way forward on a host with no desktop.
  document.getElementById("galleryFolderBrowse")?.addEventListener("click", async () => {
    const path = await _studioPickFolder({ purpose: "gallery", start: _galFolderInput?.value });
    if (path && _galFolderInput) {
      _galFolderInput.value = path;
      _syncGalFolder();
      // Picking a save destination is an explicit write intent → trust it.
      if (await _trustSaveFolder(path)) _renderTrustedRoots();
    }
  });
  // Open — reveal the configured folder on the server machine.
  document.getElementById("galleryFolderOpen")?.addEventListener("click", async () => {
    const dir = (_galFolderInput?.value || "").trim();
    if (!dir) { showToast("No Gallery folder set", "info"); return; }
    try {
      const r = await fetch(API.base + "/studio/open_folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: dir }),
      });
      const data = await r.json();
      if (data.ok) showToast("Opened Gallery folder", "success");
      else showToast(data.error || "Could not open folder", "error");
    } catch (e) {
      showToast("Could not open folder: " + e.message, "error");
    }
  });

  // ===== Save tree: Studio folders vs Neo's own per-mode output dirs =====
  const _saveTreeSelect = document.getElementById("settingSaveTree");
  const _syncSaveTree = () => {
    State.saveTree = _saveTreeSelect?.value === "neo" ? "neo" : "studio";
    window.Prefs?.set("save_tree", State.saveTree);
  };
  _saveTreeSelect?.addEventListener("change", _syncSaveTree);

  // ===== Auto-save folder (where generated images are written) =====
  const _saveDirInput = document.getElementById("settingSaveDir");
  const _syncSaveDir = () => {
    State.saveDir = (_saveDirInput?.value || "").trim();
    window.Prefs?.set("save_dir", State.saveDir);
  };
  _saveDirInput?.addEventListener("input", _syncSaveDir);
  _saveDirInput?.addEventListener("change", _syncSaveDir);

  // ===== File name pattern (NM1) =====
  const _namePatternInput = document.getElementById("settingNamePattern");
  const _syncNamePattern = () => {
    State.namePattern = (_namePatternInput?.value || "").trim();
    window.Prefs?.set("name_pattern", State.namePattern);
    _renderNamePatternPreview();
  };
  _namePatternInput?.addEventListener("input", _syncNamePattern);
  _namePatternInput?.addEventListener("change", _syncNamePattern);
  _renderNamePatternPreview();
  document.getElementById("saveDirBrowse")?.addEventListener("click", async () => {
    // Blank opens in Studio's own output folder: the server knows where that is.
    const path = await _studioPickFolder({ purpose: "save", start: _saveDirInput?.value });
    if (path && _saveDirInput) {
      _saveDirInput.value = path;
      _syncSaveDir();
      // Picking a save destination is an explicit write intent → trust it.
      if (await _trustSaveFolder(path)) _renderTrustedRoots();
    }
  });
  document.getElementById("saveDirOpen")?.addEventListener("click", async () => {
    // OF1. Blank opens Studio's own output folder -- where a blank setting
    // saves -- rather than refusing; the server decides which folder that is.
    const dir = (_saveDirInput?.value || "").trim();
    try {
      const r = await fetch(API.base + "/studio/open_folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: dir }),
      });
      const data = await r.json();
      if (data.ok) showToast("Opened save folder", "success");
      // A host with no file manager (a container) says where the folder is.
      else if (data.unavailable && data.path) showToast("Save folder on the server: " + data.path, "info");
      else showToast(data.error || "Could not open folder", "error");
    } catch (e) {
      showToast("Could not open folder: " + e.message, "error");
    }
  });
  document.getElementById("saveDirTrust")?.addEventListener("click", async () => {
    if (await _trustSaveFolder((_saveDirInput?.value || "").trim())) _renderTrustedRoots();
  });

  // ---- Model folders -------------------------------------------------
  //
  // ON1b (2026-10-21). One LIST of folders, any number, each walked through
  // its subfolders with every file sorted by what it is. The rows -- path,
  // what the folder holds, its Unrecognized panel, Remove -- are drawn by
  // `studio-dir-picker.js`, which also owns Add and saves at once. This file
  // keeps what other surfaces share: the owner wording for a folder's status,
  // Browse (the system's folder dialog, FP1), and the network switch.
  //
  // The browser validates nothing about the filesystem: it posts text to the
  // protected settings route and renders what comes back, so a bad path
  // produces a stable code and an unchanged config rather than a JavaScript
  // guess about whether a directory exists.

  function _modelRootStatusText(entry) {
    if (!entry) return _i18n("settings.modelFolders.unconfigured", "Not configured");
    if (entry.status === "not_configured") {
      return _i18n("settings.modelFolders.unconfigured", "Not configured");
    }
    if (entry.status === "unreachable") {
      // A network folder whose machine is not answering. Saved, not refused:
      // nothing about it is wrong, and Refresh model list tries it again.
      return _i18n("settings.modelFolders.offline", "Offline — that network folder is not answering. Press Refresh model list once its machine is on.");
    }
    if (entry.status === "refused") {
      // Never the raw backend exception. A stable code maps to owner wording.
      const known = {
        HEADLESS_CATALOGUE_ROOT_UNAVAILABLE:     "settings.modelFolders.err.missing",
        HEADLESS_CATALOGUE_ROOT_NOT_A_DIRECTORY: "settings.modelFolders.err.notFolder",
        HEADLESS_CATALOGUE_ROOT_NETWORK_LOCATION:"settings.modelFolders.err.network",
        HEADLESS_CATALOGUE_ROOT_DEVICE_NAMESPACE:"settings.modelFolders.err.network",
        HEADLESS_CATALOGUE_ROOT_IS_FILESYSTEM_ROOT: "settings.modelFolders.err.wholeDrive",
        HEADLESS_CATALOGUE_ROOT_NOT_ABSOLUTE:    "settings.modelFolders.err.notAbsolute",
      };
      const fallbacks = {
        "settings.modelFolders.err.missing":    "Unavailable — that folder was not found",
        "settings.modelFolders.err.notFolder":  "Unavailable — that is a file, not a folder",
        "settings.modelFolders.err.network":    "Unavailable — turn on Allow network model folders to use a folder on another machine",
        "settings.modelFolders.err.wholeDrive": "Unavailable — pick a folder, not a whole drive",
        "settings.modelFolders.err.notAbsolute":"Unavailable — use a full path",
      };
      const key = known[entry.reason_code];
      return key ? _i18n(key, fallbacks[key]) : _i18n("settings.modelFolders.err.generic", "Unavailable — that folder could not be used");
    }
    const count = Number(entry.entry_count || 0);
    if (!count) return _i18n("settings.modelFolders.ready.none", "Ready · no models found in this folder");
    const base = count === 1
      ? _i18n("settings.modelFolders.ready.one", "Ready · 1 model")
      : _i18n("settings.modelFolders.ready.many", "Ready · {n} models", { n: count });
    if (entry.truncated) {
      return base + " · " + _i18n("settings.modelFolders.truncated", "list truncated, folder contains more");
    }
    return base;
  }

  // The picker renders folder rows with the same words.
  window.studioModelFolderStatus = _modelRootStatusText;
  window.loadRegistries = _loadRegistries;

  // Held per process by the server and never persisted; refreshed on each read.
  let _modelRootToken = "";

  function _renderNetworkToggle(document_) {
    // The server owns the switch; the knob only ever mirrors what it said.
    const networkToggle = document.getElementById("toggleNetworkModelFolders");
    if (networkToggle && document_ && typeof document_.allow_network_model_roots === "boolean") {
      networkToggle.classList.toggle("on", document_.allow_network_model_roots);
    }
  }

  async function _readModelRoots() {
    try {
      const response = await fetch(API.base + "/studio/settings/model_roots");
      if (!response.ok) return null;
      const document_ = await response.json();
      _modelRootToken = document_.token || "";
      _renderNetworkToggle(document_);
      return document_;
    } catch (_) {
      return null;
    }
  }
  window.readModelRoots = _readModelRoots;

  // FP1: the system's folder dialog, opened in the folder typed here or, if
  // none, the first library folder. The chosen folder is ADDED -- Add saves
  // at once, so a fill-the-box step would only be one more click.
  document.getElementById("modelLibraryBrowse")?.addEventListener("click", async () => {
    const input = document.getElementById("modelLibraryInput");
    const configured = window.StudioDirPicker?.library?.() || [];
    const start = (input?.value || "").trim() || (configured[0] && configured[0].path) || "";
    const path = await _studioPickFolder({ purpose: "library", start });
    if (!path) return;
    if (window.StudioDirPicker && typeof window.StudioDirPicker.addFolder === "function") {
      window.StudioDirPicker.addFolder(path);
      if (input) input.value = "";
    } else if (input) {
      input.value = path;
    }
  });

  // "Allow network model folders" saves on its own click, as one transaction
  // with the folders that are configured right now. Turning it off while a
  // network folder is configured is refused by the server, and the knob goes
  // back.
  document.getElementById("toggleNetworkModelFolders")?.addEventListener("click", async (event) => {
    const toggle = event.currentTarget;
    // The generic .toggle-track handler has already flipped the knob.
    const wanted = toggle.classList.contains("on");
    const current = await _readModelRoots();
    toggle.classList.toggle("on", wanted);
    const library = (current && current.model_library) || [];
    try {
      const response = await fetch(API.base + "/studio/settings/model_roots", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Studio-Settings-Token": _modelRootToken,
        },
        body: JSON.stringify({ model_library: library, allow_network_model_roots: wanted }),
      });
      const document_ = await response.json();
      if (!response.ok) {
        toggle.classList.toggle("on", !wanted);
        const note = document.getElementById("modelLibraryMessage");
        if (note) note.textContent = _modelRootSaveError(document_);
        showToast(_i18n("settings.modelFolders.network.failed", "Network folder setting not changed"), "error");
        return;
      }
      _renderNetworkToggle(document_);
      if (window.StudioDirPicker && typeof window.StudioDirPicker.refresh === "function") {
        window.StudioDirPicker.refresh().catch(() => {});
      }
      showToast(wanted
        ? _i18n("settings.modelFolders.network.on", "Network model folders allowed")
        : _i18n("settings.modelFolders.network.off", "Network model folders turned off"), "success");
    } catch (_) {
      toggle.classList.toggle("on", !wanted);
    }
  });

  function _modelRootSaveError(document_) {
    const code = (document_ && document_.code) || "";
    const roleWords = {
      HEADLESS_CATALOGUE_ROOT_UNAVAILABLE:       "One of those folders was not found. Nothing was changed.",
      HEADLESS_CATALOGUE_ROOT_NOT_A_DIRECTORY:   "One of those paths is a file, not a folder. Nothing was changed.",
      HEADLESS_CATALOGUE_ROOT_NETWORK_LOCATION:  "That is a folder on another machine. Turn on Allow network model folders first. Nothing was changed.",
      HEADLESS_CATALOGUE_ROOT_DEVICE_NAMESPACE:  "That path form is not supported. Nothing was changed.",
      HEADLESS_CATALOGUE_ROOT_IS_FILESYSTEM_ROOT:"Pick a folder rather than a whole drive. Nothing was changed.",
      HEADLESS_CATALOGUE_ROOT_NOT_ABSOLUTE:      "Use a full path. Nothing was changed.",
      STUDIO_SETTINGS_CONFIG_UNREADABLE:         "Folders applied, but studio-config.json could not be read to save them.",
      STUDIO_SETTINGS_CONFIG_UNWRITABLE:         "Folders applied, but could not be saved for next launch.",
    };
    return roleWords[code] || _i18n("settings.modelFolders.saveGenericError", "Those folders could not be used. Nothing was changed.");
  }

  // Populate the three fields and their statuses on load, so opening Settings
  // shows what is actually configured rather than three blank boxes.
  _readModelRoots();
  // ---- end model folders ----
  //
  // A closing marker, because the model-folders contract tests slice this
  // section out of app.js by text. They used to take a fixed 9000 characters
  // from the opening banner, which reached 63 characters PAST this point --
  // so `galleryFolderTrust` below was inside the window, and an assertion
  // about what the model-folders code is allowed to do was reading gallery
  // code. The next edit either side of the boundary would have moved that
  // window again.
  document.getElementById("galleryFolderTrust")?.addEventListener("click", async () => {
    if (await _trustSaveFolder((_galFolderInput?.value || "").trim())) _renderTrustedRoots();
  });
  _renderTrustedRoots();

  // ===== Auto Watermark =====
  const _wmToggle = document.getElementById("toggleWatermark");
  const _wmSelect = document.getElementById("settingWatermark");
  const _wmOpts = document.getElementById("watermarkOpts");
  const _wmPos = document.getElementById("settingWatermarkPosition");
  const _wmOpacity = document.getElementById("settingWatermarkOpacity");
  const _wmScale = document.getElementById("settingWatermarkScale");
  const _wmMargin = document.getElementById("settingWatermarkMargin");
  const _wmRotation = document.getElementById("settingWatermarkRotation");

  // Populate the watermark dropdown from <ext>/watermarks/, preserving the
  // current selection across refreshes (same pattern as the model select).
  function _loadWatermarks() {
    if (!_wmSelect) return Promise.resolve();
    const prev = State.watermarkName || _wmSelect.value || "";
    return API.watermarks().then(list => {
      const items = Array.isArray(list) ? list : [];
      _wmSelect.innerHTML = `<option value="">— None —</option>` +
        items.map(w => `<option value="${w.name}">${w.name}</option>`).join("");
      if (prev && items.some(w => w.name === prev)) _wmSelect.value = prev;
      try { window.StudioSearchableSelect?.attach(_wmSelect, { placeholder: "— Select watermark —", searchPlaceholder: "Filter…" }); } catch (_) {}
    }).catch(() => {});
  }

  _wmToggle?.addEventListener("click", () => {
    State.watermarkEnable = _wmToggle.classList.contains("on");
    if (_wmOpts) _wmOpts.style.display = State.watermarkEnable ? "" : "none";
    if (State.watermarkEnable) _loadWatermarks();
  });
  _wmSelect?.addEventListener("change", () => { State.watermarkName = _wmSelect.value || ""; });
  const _wmMode = document.getElementById("settingWatermarkMode");
  _wmMode?.addEventListener("change", () => {
    State.watermarkApplyMode = _wmMode.value === "generation" ? "generation" : "export";
  });
  _wmPos?.addEventListener("change", () => { State.watermarkPosition = _wmPos.value || "bottom-right"; });
  _wmOpacity?.addEventListener("input", () => {
    const v = parseInt(_wmOpacity.value);
    const lbl = document.getElementById("settingWatermarkOpacityVal");
    if (lbl) lbl.textContent = v + "%";
    State.watermarkOpacity = v / 100;
  });
  _wmScale?.addEventListener("input", () => {
    const v = parseInt(_wmScale.value);
    const lbl = document.getElementById("settingWatermarkScaleVal");
    if (lbl) lbl.textContent = v + "%";
    State.watermarkScale = v / 100;
  });
  _wmMargin?.addEventListener("input", () => {
    const v = parseInt(_wmMargin.value);
    const lbl = document.getElementById("settingWatermarkMarginVal");
    if (lbl) lbl.textContent = v + "px";
    State.watermarkMargin = v;
  });
  _wmRotation?.addEventListener("input", () => {
    const v = parseInt(_wmRotation.value);
    const lbl = document.getElementById("settingWatermarkRotationVal");
    if (lbl) lbl.textContent = v + "°";
    State.watermarkRotation = v;
  });
  document.getElementById("watermarkRefresh")?.addEventListener("click", () => {
    _loadWatermarks().then(() => showToast("Watermark list refreshed", "info"));
  });
  document.getElementById("watermarkOpenFolder")?.addEventListener("click", () => {
    API.openWatermarksFolder().then(resp => {
      const hint = document.getElementById("watermarkFolderHint");
      if (resp && resp.unavailable && resp.path) {
        if (hint) { hint.textContent = "Drop watermark files here: " + resp.path; hint.style.display = ""; }
        showToast("Folder picker unavailable — path shown below.", "info");
      } else if (resp && resp.ok) {
        showToast("Opened watermarks folder", "success");
      }
    }).catch(() => {});
  });
  // Populate on init so the dropdown is ready when the group is opened.
  _loadWatermarks();

  // ===== UX-013: VRAM MANAGEMENT =====

  // Manual unload button
  document.getElementById("unloadModelBtn")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    const failed = () => showToast(_i18n("toast.model.unloadFailed", "Could not unload the model."), "error");
    try {
      showToast(_i18n("toast.model.unloading", "Unloading model..."), "info");
      const r = await API.unloadModel();
      if (!r?.ok) return failed();
      if (r.status === "deferred") {
        showToast(_i18n("toast.model.unloadDeferred", "The model will unload after the current job."), "info");
        return;
      }
      const already = r.status === "already_unloaded";
      if (!already && r.status !== "unloaded" && r.unloaded !== true) return failed();
      StatusBar.setModelUnloaded();
      if (already) {
        showToast(_i18n("toast.model.alreadyUnloaded", "Model already unloaded"), "info");
      } else {
        showToast(_i18n("toast.model.unloadedVRAM", "Model unloaded from VRAM"), "success");
      }
      const v = await API.vram().catch(() => null);
      if (v?.available) StatusBar.setVRAM(v.allocated_gb, v.reserved_gb, v.total_gb);
    } catch (_) {
      failed();
    } finally {
      button.disabled = false;
    }
  });

  // GPU Weights slider — the displayed/saved value is GB for model weights.
  // Backend still expects "GB to reserve", so we invert at send time:
  //   reserveGB = totalGB - weightsGB
  // At weightsGB === 0 the slider shows "Auto" and we send a reset.
  const _vramSlider = document.getElementById("vramReserveSlider");
  const _vramSliderVal = document.getElementById("vramReserveVal");
  const _vramLabel = (v) => parseFloat(v) === 0 ? "Auto" : parseFloat(v).toFixed(1) + " GB";
  const _vramSendWeights = async (weightsGB) => {
    if (weightsGB === 0) {
      return fetch(API.base + "/studio/vram_reserve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gb: 0, reset: true }),
      }).then(res => res.json());
    }
    const totalGB = parseFloat(_vramSlider.dataset.totalGb || _vramSlider.max) || 0;
    const reserveGB = Math.max(0, totalGB - weightsGB);
    return fetch(API.base + "/studio/vram_reserve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gb: reserveGB }),
    }).then(res => res.json());
  };
  if (_vramSlider) {
    // Numeric preference — the retired "studio-vram-reserve" key meant the
    // opposite semantic, so only "vram_weights" values are honored.
    const _savedWeights = window.Prefs?.get("vram_weights");
    const saved = Number.isFinite(_savedWeights) ? String(_savedWeights) : "";
    if (saved) {
      _vramSlider.value = saved;
      if (_vramSliderVal) _vramSliderVal.textContent = _vramLabel(saved);
    }
    _vramSlider.addEventListener("input", () => {
      if (_vramSliderVal) _vramSliderVal.textContent = _vramLabel(_vramSlider.value);
    });
    _vramSlider.addEventListener("change", async () => {
      const gb = parseFloat(_vramSlider.value);
      if (Number.isFinite(gb)) window.Prefs?.set("vram_weights", gb);
      if (gb === 0) {
        try {
          await _vramSendWeights(0);
          showToast(_i18n("toast.gpuWeights.reset", "GPU weights reset to Forge default"), "success");
          _refreshVRAM();
        } catch (e) { showToast("GPU weights error: " + e.message, "error"); }
        return;
      }
      try {
        const r = await _vramSendWeights(gb);
        if (r.ok) {
          showToast(`GPU weights set to ${gb.toFixed(1)} GB`, "success");
          _refreshVRAM();
        } else {
          showToast(_i18n("toast.gpuWeights.failed", "Failed to set GPU weights"), "error");
        }
      } catch (e) {
        showToast("GPU weights error: " + e.message, "error");
      }
    });
    // Set slider max to actual VRAM (leave 0.5 GB headroom for safety) and
    // re-apply saved weights on boot once we know the total.
    API.vram().then(v => {
      if (v.available && v.total_gb > 0) {
        _vramSlider.dataset.totalGb = String(v.total_gb);
        const maxWeights = Math.max(1, Math.floor((v.total_gb - 0.5) * 4) / 4);
        _vramSlider.max = maxWeights;
        if (saved && parseFloat(saved) > 0) {
          _vramSendWeights(parseFloat(saved)).catch(() => {});
        }
      }
    }).catch(() => {});
  }

  // Auto-unload toggle
  const _autoUnloadToggle = document.getElementById("toggleAutoUnload");
  const _autoUnloadRow = document.getElementById("autoUnloadMinutesRow");
  const _autoUnloadSlider = document.getElementById("autoUnloadMinutes");
  const _autoUnloadVal = document.getElementById("autoUnloadMinutesVal");

  // Restore auto-unload settings from preferences ({ enabled, minutes })
  const au = window.Prefs?.get("auto_unload");
  if (au && typeof au === "object") {
    if (au.enabled) _autoUnloadToggle?.classList.add("on");
    if (_autoUnloadSlider && au.minutes) _autoUnloadSlider.value = au.minutes;
    if (_autoUnloadVal && au.minutes) _autoUnloadVal.textContent = au.minutes + " min";
    if (au.enabled && _autoUnloadRow) _autoUnloadRow.style.display = "";
    // Sync to server
    API.autoUnload({ enabled: !!au.enabled, minutes: au.minutes || 10 }).catch(() => {});
  }

  _autoUnloadToggle?.addEventListener("click", () => {
    const on = _autoUnloadToggle.classList.contains("on");
    if (_autoUnloadRow) _autoUnloadRow.style.display = on ? "" : "none";
    const minutes = parseInt(_autoUnloadSlider?.value) || 10;
    API.autoUnload({ enabled: on, minutes }).catch(() => {});
    window.Prefs?.set("auto_unload", { enabled: on, minutes });
  });

  _autoUnloadSlider?.addEventListener("input", () => {
    const v = _autoUnloadSlider.value;
    if (_autoUnloadVal) _autoUnloadVal.textContent = v + " min";
  });
  _autoUnloadSlider?.addEventListener("change", () => {
    const minutes = parseInt(_autoUnloadSlider.value) || 10;
    const on = _autoUnloadToggle?.classList.contains("on") ?? false;
    API.autoUnload({ enabled: on, minutes }).catch(() => {});
    window.Prefs?.set("auto_unload", { enabled: on, minutes });
  });

  // ===== UX-014: REMEMBER LAST SESSION =====

  // Restore toggle state from preferences (this toggle is self-referential —
  // it must persist independently of the session data it controls)
  const _rememberToggle = document.getElementById("toggleRememberSession");
  if (window.Prefs?.get("remember_session", false) === true) {
    _rememberToggle?.classList.add("on");
  }
  _rememberToggle?.addEventListener("click", () => {
    const on = _rememberToggle?.classList.contains("on") ?? false;
    window.Prefs?.set("remember_session", on);
    if (!on) {
      // Turning it off DELETES the snapshot, server-side. Stopping only the
      // restore would leave the old state on disk, ready to reappear the
      // moment the owner re-enabled the feature -- the "resurrects" defect.
      localStorage.removeItem("studio-session-data");
      _sessionRevision = 0;
      API.generate({action: "delete_session"})
        .catch((e) => {
          // Do not pretend it worked. If the delete failed the snapshot is
          // still there, and the owner is entitled to know before they rely
          // on it being gone.
          console.warn("[Studio] Could not delete the remembered session:", e);
          try {
            showToast(_i18n("toast.session.deleteFailed",
              "Remember Last Session was turned off, but the saved session could not be removed."),
              "error");
          } catch (_) {}
        });
    }
  });

  // ===== GPU TILE COMPOSITING =====
  // The toggle is the REQUESTED preference, not the effective mode. A job
  // may legitimately run with this on and still composite on the CPU when
  // the frame will not fit, so an automatic fallback must never write the
  // toggle back off -- the owner did not change their mind.
  const _gpuTileCompositeToggle = document.getElementById("toggleGpuTileComposite");
  if (window.Prefs?.get("gpu_tile_compositing", true) !== false) {
    _gpuTileCompositeToggle?.classList.add("on");
  }
  _gpuTileCompositeToggle?.addEventListener("click", () => {
    const on = _gpuTileCompositeToggle?.classList.contains("on") ?? false;
    window.Prefs?.set("gpu_tile_compositing", on);
  });

  // ===== AUTO DETAIL: MATCH COLOURS (AC1) =====
  // On unless the owner turns it off. Server-snapshotted at Generate, like the
  // toggle above: the page stores the preference and sends nothing with a job.
  const _adColorMatchToggle = document.getElementById("toggleAdColorMatch");
  if (window.Prefs?.get("auto_detail_color_match", true) !== false) {
    _adColorMatchToggle?.classList.add("on");
  }
  _adColorMatchToggle?.addEventListener("click", () => {
    const on = _adColorMatchToggle?.classList.contains("on") ?? false;
    window.Prefs?.set("auto_detail_color_match", on);
  });

  // ===== UPSCALER HALF PRECISION (SP1) =====
  // Off unless the owner turns it on: it changes the upscaled picture slightly.
  // Server-snapshotted at Generate, like the toggle above.
  const _upscalerHalfToggle = document.getElementById("toggleUpscalerHalf");
  if (window.Prefs?.get("upscaler_half_precision", false) === true) {
    _upscalerHalfToggle?.classList.add("on");
  }
  _upscalerHalfToggle?.addEventListener("click", () => {
    const on = _upscalerHalfToggle?.classList.contains("on") ?? false;
    window.Prefs?.set("upscaler_half_precision", on);
  });

  // ===== HEATMAP DATA (HM2) =====
  // The capture toggle is a server-snapshotted preference, exactly as the one
  // above. The folder is NOT a preference: it changes only together with the
  // files, through the server's move (copy, verify, then name the new folder),
  // so the page shows what /studio/attention/store reports and posts intent.
  const _attnToggle = document.getElementById("toggleAttentionCapture");
  if (window.Prefs?.get("attention_capture", true) !== false) {
    _attnToggle?.classList.add("on");
  }
  _attnToggle?.addEventListener("click", () => {
    const on = _attnToggle?.classList.contains("on") ?? false;
    window.Prefs?.set("attention_capture", on);
    _refreshAttentionStore();
  });
  const _attnFolderInput = document.getElementById("settingAttentionFolder");
  const _attnReadout = document.getElementById("attentionStoreReadout");
  let _attnStatus = null;
  function _attnBytes(n) {
    const v = Number(n || 0);
    if (v >= 1024 ** 3) return (v / 1024 ** 3).toFixed(1) + " GB";
    if (v >= 1024 ** 2) return (v / 1024 ** 2).toFixed(1) + " MB";
    if (v >= 1024) return Math.round(v / 1024) + " KB";
    return v + " B";
  }
  async function _attnPost(body) {
    const r = await fetch(API.base + "/studio/attention/store", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await r.json(); } catch (_) {}
    return data;
  }
  async function _refreshAttentionStore() {
    if (!_attnReadout) return;
    try {
      const r = await fetch(API.base + "/studio/attention/store");
      _attnStatus = r.ok ? await r.json() : null;
    } catch (_) { _attnStatus = null; }
    const s = _attnStatus;
    if (!s || !s.available) {
      _attnReadout.textContent = _i18n("settings.heatmap.unavailable", "Heatmap data is not kept on this host.");
      return;
    }
    if (_attnFolderInput && document.activeElement !== _attnFolderInput) _attnFolderInput.value = s.folder || "";
    const where = s.is_default
      ? _i18n("settings.heatmap.where.default", "Studio's own data folder")
      : _i18n("settings.heatmap.where.custom", "Your folder");
    const files = Number(s.files || 0);
    let text = where + " · " + (files === 1
      ? _i18n("settings.heatmap.one", "1 image")
      : _i18n("settings.heatmap.many", "{n} images", { n: files.toLocaleString() })) + " · " + _attnBytes(s.bytes);
    if (s.refused) text += " · " + s.refused;
    else if (Number(s.orphan_files || 0) > 0) {
      text += " · " + _i18n("settings.heatmap.orphans", "{n} left over from deleted pictures ({size})",
        { n: Number(s.orphan_files).toLocaleString(), size: _attnBytes(s.orphan_bytes) });
    }
    if (s.capture === false) text = _i18n("settings.heatmap.off", "Capture is off.") + " " + text;
    _attnReadout.textContent = text;
  }
  document.getElementById("attentionFolderClean")?.addEventListener("click", async () => {
    await _refreshAttentionStore();
    const s = _attnStatus;
    if (!s?.available) return;
    if (s.refused) { showToast(s.refused, "info"); return; }
    const n = Number(s.orphan_files || 0);
    if (!n) { showToast(_i18n("settings.heatmap.nothing", "Nothing to clean up."), "info"); return; }
    if (!(await studioConfirm(_i18n("settings.heatmap.confirmClean",
      "Delete {n} heatmap files ({size}) whose pictures are gone?", { n, size: _attnBytes(s.orphan_bytes) }),
      { confirm: _i18n("dialog.delete", "Delete"), danger: true }))) return;
    const data = await _attnPost({ action: "clean" });
    if (data.ok) {
      showToast(_i18n("settings.heatmap.cleaned", "Removed {n} files ({size}).",
        { n: data.removed, size: _attnBytes(data.freed_bytes) }), "success");
    } else showToast(data.error || _i18n("settings.heatmap.cleanFailed", "Could not clean up."), "error");
    _refreshAttentionStore();
  });
  // FP1. Browse fills the field and moves nothing: Move here, with its
  // confirmation, is still what moves the data.
  document.getElementById("attentionFolderBrowse")?.addEventListener("click", async () => {
    const path = await _studioPickFolder({ purpose: "heatmap", start: _attnFolderInput?.value || _attnStatus?.folder });
    if (path && _attnFolderInput) _attnFolderInput.value = path;
  });
  document.getElementById("attentionFolderMove")?.addEventListener("click", async () => {
    const folder = (_attnFolderInput?.value || "").trim();
    const s = _attnStatus;
    if (!folder || (s && folder === s.folder)) {
      showToast(_i18n("settings.heatmap.typeFolder", "Choose the folder to move to with Browse, or type its full path."), "info");
      return;
    }
    if (!(await studioConfirm(_i18n("settings.heatmap.confirmMove", "Move the heatmap data ({size}) to {folder}?",
      { size: _attnBytes(s?.bytes), folder }), { confirm: _i18n("dialog.move", "Move") }))) return;
    const data = await _attnPost({ action: "move", folder });
    if (data.ok) {
      showToast(_i18n("settings.heatmap.moved", "Moved {n} files.", { n: data.moved }), "success");
      if (data.left_behind) {
        showToast(_i18n("settings.heatmap.leftBehind",
          "{n} files could not be removed from the old folder.", { n: data.left_behind }), "info");
      }
    } else showToast(data.error || _i18n("settings.heatmap.moveFailed", "Could not move the heatmap data."), "error");
    _refreshAttentionStore();
  });
  document.getElementById("attentionFolderOpen")?.addEventListener("click", async () => {
    const data = await _attnPost({ action: "open" });
    if (!data.ok) {
      showToast((data.error || _i18n("settings.heatmap.openFailed", "Could not open the folder."))
        + (data.path ? " " + data.path : ""), "error");
    }
  });
  _refreshAttentionStore();

  // ===== GPU (G1) =====
  // Shown only when there is a choice to make. The pick is saved as a
  // preference and applied by the launcher at the NEXT start: a running
  // engine cannot move its models to another card.
  (async () => {
    const row = document.getElementById("gpuDeviceRow");
    const select = document.getElementById("settingGpuDevice");
    const status = document.getElementById("gpuDeviceStatus");
    if (!row || !select) return;
    let info;
    try {
      const r = await fetch(API.base + "/studio/gpus");
      if (!r.ok) return;
      info = await r.json();
    } catch (_) { return; }
    const gpus = Array.isArray(info.gpus) ? info.gpus : [];
    if (gpus.length < 2) return;
    const label = (g) => g.index + ": " + g.name + (g.memory_gb ? " (" + g.memory_gb + " GB)" : "");
    select.innerHTML = "";
    const auto = document.createElement("option");
    auto.value = "auto";
    auto.textContent = _i18n("settings.vram.gpuDevice.auto", "Automatic");
    select.appendChild(auto);
    for (const g of gpus) {
      const opt = document.createElement("option");
      opt.value = String(g.index);
      opt.textContent = label(g);
      select.appendChild(opt);
    }
    select.value = info.selected || "auto";
    const renderStatus = (restart) => {
      if (!status) return;
      if (info.source === "environment") {
        status.textContent = _i18n("settings.vram.gpuDevice.environment",
          "CUDA_VISIBLE_DEVICES is set where Studio was started, so this choice is not applied.");
      } else if (restart) {
        status.textContent = _i18n("settings.vram.gpuDevice.restart",
          "Restart Studio to switch to this GPU.");
      } else if (info.in_use) {
        status.textContent = _i18n("settings.vram.gpuDevice.inUse", "In use: {name}",
          { name: label(info.in_use) });
      } else {
        status.textContent = "";
      }
    };
    renderStatus(!!info.restart_required);
    row.hidden = false;
    select.addEventListener("change", () => {
      window.Prefs?.set("gpu_device", select.value);
      renderStatus(true);
      showToast(_i18n("settings.vram.gpuDevice.saved", "GPU saved. Restart Studio to use it."), "info");
    });
  })();

  // ===== WORKFLOW DEFAULTS =====
  // Param IDs to save/restore, organized by category for UX-016.
  // type: "val" = .value, "check" = .classList.contains("checked"), "checkbox" = .checked, "on"/"active"/"open" = classList
  const DEFAULTS_CATEGORIES = {
    prompts: [
      ["paramPrompt", "val"], ["paramNeg", "val"],
      ["paramLoraStack", "val"],
    ],
    gen: [
      ["paramModel", "val"],
      ["paramVAE", "val"],
      ["paramTextEncoder", "val"],
      ["paramSampler", "val"], ["paramScheduler", "val"],
      ["paramSteps", "val"], ["paramCFG", "val"], ["paramDenoise", "val"],
      ["paramWidth", "val"], ["paramHeight", "val"],
      ["paramBatch", "val"], ["paramBatchSize", "val"],
      ["arRandBase", "checkbox"], ["arRandRatio", "checkbox"], ["arRandOrientation", "checkbox"],
      ["arBasePoolData", "val"], ["arRatioPoolData", "val"],
    ],
    hires: [
      ["checkHires", "check"], ["paramHrUpscaler", "val"], ["paramHrScale", "val"],
      ["paramHrSteps", "val"], ["paramHrDenoise", "val"], ["paramHrCFG", "val"],
      ["paramHrCheckpoint", "val"], ["paramHrTextEncoder", "val"], ["paramHrVAE", "val"],
      ["checkRefiner", "check"], ["paramRefinerCheckpoint", "val"],
      ["paramRefinerSwitch", "val"], ["paramRefinerCFG", "val"],
      ["paramRefinerLoraMode", "val"], ["refinerLoraStack", "val"],
    ],
    ad: [
      ["checkAD", "check"],
      ["checkAD1", "check"], ["paramAD1Model", "val"],
      ["paramAD1Conf", "val"], ["paramAD1Denoise", "val"],
      ["paramAD1Blur", "val"], ["paramAD1Prompt", "val"], ["adLoraStack1", "val"], ["paramAD1Words", "val"],
      ["checkAD2", "check"], ["paramAD2Model", "val"],
      ["paramAD2Conf", "val"], ["paramAD2Denoise", "val"],
      ["paramAD2Blur", "val"], ["paramAD2Prompt", "val"], ["adLoraStack2", "val"], ["paramAD2Words", "val"],
      ["checkAD3", "check"], ["paramAD3Model", "val"],
      ["paramAD3Conf", "val"], ["paramAD3Denoise", "val"],
      ["paramAD3Blur", "val"], ["paramAD3Prompt", "val"], ["adLoraStack3", "val"], ["paramAD3Words", "val"],
    ],
    upscale: [
      ["paramUpscaleModel", "val"], ["paramUpscaleScale", "val"],
      ["checkUpscaleRefine", "check"],
      ["checkUpscaleAD", "check"],
    ],
    canvas: [
      ["toggleGrid", "on"],
      ["toggleMousePress", "on"],
      ["pressureBtn", "active"], ["pressureSizeBtn", "active"], ["pressureOpacityBtn", "active"],
      ["toggleSaveOutputs", "on"], ["toggleLivePreview", "on"],
      ["toggleMetadata", "on"],
      // Panel collapse state (Generate tab sections)
      ["panelSampling", "open"], ["panelCanvas", "open"], ["panelSeedBatch", "open"],
      ["panelSoftInpaint", "open"], ["panelHires", "open"], ["panelRefiner", "open"],
      ["panelAD", "open"], ["panelUpscale", "open"], ["panelCN", "open"],
    ],
    format: [
      ["settingSaveFormat", "val"], ["settingJpegQuality", "val"], ["settingWebpQuality", "val"],
      ["toggleWebpLossless", "on"], ["settingGalleryFolder", "val"],
      ["settingSaveDir", "val"], ["settingSaveTree", "val"],
    ],
    // Watermark settings persist regardless of the enable toggle, so a user's
    // configured mark/position/sliders survive disabling + reload.
    watermark: [
      ["toggleWatermark", "on"], ["settingWatermark", "val"],
      ["settingWatermarkMode", "val"],
      ["settingWatermarkPosition", "val"], ["settingWatermarkOpacity", "val"],
      ["settingWatermarkScale", "val"], ["settingWatermarkMargin", "val"],
      ["settingWatermarkRotation", "val"],
    ],
    brush: [
      ["paramBrushSize", "val"],
    ],
    inpaint: [
      ["paramInpaintArea", "val"], ["paramFill", "val"],
      ["paramMaskBlur", "val"], ["paramPadding", "val"],
    ],
  };

  // Flat array of all params (used by server defaults which always save everything)
  const DEFAULTS_PARAMS = Object.values(DEFAULTS_CATEGORIES).flat();

  // UX-016: Get enabled session categories from checkboxes
  function _getSessionCategories() {
    const cats = {};
    document.querySelectorAll(".session-cat").forEach(cb => {
      cats[cb.dataset.cat] = cb.checked;
    });
    return cats;
  }

  // UX-016: Get the filtered param list based on enabled categories
  function _getSessionParams() {
    const cats = _getSessionCategories();
    const params = [];
    for (const [cat, entries] of Object.entries(DEFAULTS_CATEGORIES)) {
      if (cats[cat] !== false) params.push(...entries); // default to included if checkbox not found
    }
    return params;
  }

  // UX-016: Show/hide category checkboxes + persist state
  const _sessionCatsDiv = document.getElementById("sessionCategories");

  function _syncSessionCatsVisibility() {
    const on = document.getElementById("toggleRememberSession")?.classList.contains("on") ?? false;
    if (_sessionCatsDiv) _sessionCatsDiv.style.display = on ? "" : "none";
  }

  // Restore category selections from localStorage
  try {
    const savedCats = JSON.parse(localStorage.getItem("studio-session-cats") || "{}");
    document.querySelectorAll(".session-cat").forEach(cb => {
      if (cb.dataset.cat in savedCats) cb.checked = savedCats[cb.dataset.cat];
    });
  } catch (_) {}

  // Persist category changes
  document.querySelectorAll(".session-cat").forEach(cb => {
    cb.addEventListener("change", () => {
      const cats = _getSessionCategories();
      localStorage.setItem("studio-session-cats", JSON.stringify(cats));
    });
  });

  // Show categories when master toggle is on
  _syncSessionCatsVisibility();
  document.getElementById("toggleRememberSession")?.addEventListener("click", _syncSessionCatsVisibility);

  // Session accordion toggle
  document.getElementById("sessionAccordionHeader")?.addEventListener("click", () => {
    const body = document.getElementById("sessionAccordionBody");
    const arrow = document.getElementById("sessionAccordionArrow");
    if (!body) return;
    const open = body.style.display === "none";
    body.style.display = open ? "" : "none";
    arrow?.classList.toggle("open", open);
  });

  // Helper: read params from DOM (shared by saveDefaults and session save)
  // paramList defaults to DEFAULTS_PARAMS (all params) for server defaults
  function _readParamsFromDOM(paramList) {
    const list = paramList || DEFAULTS_PARAMS;
    const data = {};
    for (const [id, type] of list) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (type === "check") data[id] = el.classList.contains("checked");
      else if (type === "on") data[id] = el.classList.contains("on");
      else if (type === "active") data[id] = el.classList.contains("active");
      else if (type === "open") data[id] = el.classList.contains("open");
      else if (type === "checkbox") data[id] = el.checked;
      else data[id] = el.value;
    }
    return data;
  }

  function saveDefaults() {
    const data = _readParamsFromDOM(); // All params for server defaults
    return API.generate({ action: "save_defaults", defaults_data: data })
      .then((result) => {
        console.log("[Studio] Saved defaults:", Object.keys(data).length, "params");
        return result;
      });
  }
  // Exposed so the first-run flow can persist its choices without going
  // through the Settings button (which fires its own toast).
  window._studioSaveDefaults = saveDefaults;

  // Cached copy of the most recently resolved defaults (server or session).
  // Used by _studioReapplyDefaults so new Canvas tabs can pick up the
  // user's saved defaults without a network round-trip on every tab.
  let _resolvedDefaults = null;

  function loadDefaults() {
    return API.generate({ action: "load_defaults" }).then(resp => {
      const data = resp?.settings;
      if (data && Object.keys(data).length > 0 && !data.defaults_saved && !data.defaults_deleted) {
        _resolvedDefaults = data;
        _applyDefaults(data);
        console.log("[Studio] Loaded defaults from server:", Object.keys(data).length, "params");
        return true;
      }
      return false;
    }).catch(() => false);
  }

  function _applyDefaults(data) {
    for (const [id, type] of DEFAULTS_PARAMS) {
      if (!(id in data)) continue;
      const el = document.getElementById(id);
      if (!el) continue;
      if (type === "check") {
        if (data[id]) el.classList.add("checked");
        else el.classList.remove("checked");
      } else if (type === "on") {
        if (data[id]) el.classList.add("on");
        else el.classList.remove("on");
      } else if (type === "active") {
        if (data[id]) el.classList.add("active");
        else el.classList.remove("active");
      } else if (type === "open") {
        // Collapse panel state — sync both body and its sibling arrow.
        // Inline max-height: "none" when opening (so dynamic content
        // can grow freely) and "" when closing (lets the closed-state
        // base rule take over). Without this, panels restored as open
        // would inherit the CSS fallback and fail to size to actual
        // content; closed ones could get stuck at the fallback height.
        if (data[id]) {
          el.classList.add("open");
          el.style.maxHeight = "none";
        } else {
          el.classList.remove("open");
          el.style.maxHeight = "";
        }
        const arrow = el.previousElementSibling?.querySelector(".collapse-arrow");
        if (arrow) {
          if (data[id]) arrow.classList.add("open");
          else arrow.classList.remove("open");
        }
      } else if (type === "checkbox") {
        el.checked = data[id];
        el.dispatchEvent(new Event("change"));
      } else {
        el.value = data[id];
        // Stash intended value for async-populated dropdowns (AD models, etc.)
        el.dataset.pendingValue = data[id];
        if (el.tagName === 'SELECT') {
          if (el.value !== String(data[id])) {
            console.warn(`[Studio Defaults] "${id}": saved value "${data[id]}" not in dropdown — option may not exist`);
          }
          // Refresh searchable-select trigger label. Setting select.value
          // is a property write, which the wrapper's MutationObserver
          // doesn't catch (it only sees attribute mutations) — so without
          // this the trigger keeps displaying whichever option's HTML
          // `selected` attribute lit it up (e.g. paramSampler always
          // showing "DPM++ 2M SDE" even when the underlying value is
          // correctly the user's saved choice).
          try { window.StudioSearchableSelect?.attach(el)?.refresh?.(); } catch (_) {}
        }
      }
    }

    // Defaults/session restore writes #adLoraStack{n}.value without an input
    // event (the "val" branch above), so rehydrate the AD LoRA chips explicitly.
    if (window.ADLoRAStack) window.ADLoRAStack.restoreFromHidden();
    // MH2. The Refiner's own LoRA chips and its mode, the same way.
    Refiner.restoreFromHidden();
    // MH1. The same write, no event: show the Hires model's components row
    // for a restored model, keeping the restored Text Encoder and VAE.
    HiresModel.refresh("restore").catch(() => {});

    // Sync canvas size to restored width/height
    const w = parseInt(document.getElementById("paramWidth")?.value) || 768;
    const h = parseInt(document.getElementById("paramHeight")?.value) || 768;
    if (window.StudioCore) {
      window.StudioCore.resizeCanvas(w, h);
      if (window.StudioUI) {
        window.StudioUI.syncCanvasToViewport();
        window.StudioCore.zoomFit();
        window.StudioUI.redraw();
      }
    }
    StatusBar.setDimensions(w, h);

    // Sync toggle side-effects to restored state
    const gridOn = document.getElementById("toggleGrid")?.classList.contains("on") ?? true;
    if (window.StudioCore) window.StudioCore.state.showGrid = gridOn;
    const mouseMedium = document.getElementById("toggleMousePress")?.classList.contains("on") ?? true;
    if (window.StudioCore) window.StudioCore.state.mousePress = mouseMedium ? 0.5 : 1;
    _syncPressureState();
    // Restored .checked classes drive the enable-gated panel regions
    // (AD slots 2/3, CN unit 2, upscale refine controls), and restored
    // values/collapse states feed the header badges.
    _syncEnableGates();
    _schedulePanelBadgeRefresh();
    State.saveOutputs = document.getElementById("toggleSaveOutputs")?.classList.contains("on") ?? true;
    State.livePreview = document.getElementById("toggleLivePreview")?.classList.contains("on") ?? true;
    State.embedMetadata = document.getElementById("toggleMetadata")?.classList.contains("on") ?? true;
    // Sync output format state
    State.galleryFolder = document.getElementById("settingGalleryFolder")?.value?.trim() || "";
    State.saveDir = document.getElementById("settingSaveDir")?.value?.trim() || "";
    State.saveTree = document.getElementById("settingSaveTree")?.value === "neo" ? "neo" : "studio";
    State.namePattern = document.getElementById("settingNamePattern")?.value?.trim() || "";
    // Read format + both independent qualities + lossless from the restored
    // DOM authoritatively (also updates slider labels and row visibility).
    syncOutputSettingsFromDOM();

    // Sync watermark state + labels from restored DOM (.value sets don't fire events)
    State.watermarkEnable = document.getElementById("toggleWatermark")?.classList.contains("on") ?? false;
    State.watermarkName = document.getElementById("settingWatermark")?.value || "";
    // Pre-mode saves have no settingWatermarkMode value, so upgrades land
    // on "export" (the new default) — the point of the change.
    State.watermarkApplyMode = document.getElementById("settingWatermarkMode")?.value === "generation"
      ? "generation" : "export";
    State.watermarkPosition = document.getElementById("settingWatermarkPosition")?.value || "bottom-right";
    const wmOp = parseInt(document.getElementById("settingWatermarkOpacity")?.value);
    const wmSc = parseInt(document.getElementById("settingWatermarkScale")?.value);
    const wmMg = parseInt(document.getElementById("settingWatermarkMargin")?.value);
    const wmRo = parseInt(document.getElementById("settingWatermarkRotation")?.value);
    State.watermarkOpacity = Number.isFinite(wmOp) ? wmOp / 100 : 1.0;
    State.watermarkScale = Number.isFinite(wmSc) ? wmSc / 100 : 0.15;
    State.watermarkMargin = Number.isFinite(wmMg) ? wmMg : 16;
    State.watermarkRotation = Number.isFinite(wmRo) ? wmRo : 0;
    const _wmOpL = document.getElementById("settingWatermarkOpacityVal");
    if (_wmOpL && Number.isFinite(wmOp)) _wmOpL.textContent = wmOp + "%";
    const _wmScL = document.getElementById("settingWatermarkScaleVal");
    if (_wmScL && Number.isFinite(wmSc)) _wmScL.textContent = wmSc + "%";
    const _wmMgL = document.getElementById("settingWatermarkMarginVal");
    if (_wmMgL && Number.isFinite(wmMg)) _wmMgL.textContent = wmMg + "px";
    const _wmRoL = document.getElementById("settingWatermarkRotationVal");
    if (_wmRoL && Number.isFinite(wmRo)) _wmRoL.textContent = wmRo + "°";
    const _wmOptsEl = document.getElementById("watermarkOpts");
    if (_wmOptsEl) _wmOptsEl.style.display = State.watermarkEnable ? "" : "none";
    if (State.watermarkEnable) { try { _loadWatermarks(); } catch (_) {} }

    // Restore AR pools from hidden inputs
    _syncPoolsFromDOM();

    // Re-render LoRA stack from restored hidden input value
    window.LoraStack?.reload();

    // Restore brush size to canvas state
    const restoredBrush = parseInt(document.getElementById("paramBrushSize")?.value);
    if (window.StudioCore && restoredBrush >= 1 && restoredBrush <= 100) {
      window.StudioCore.state.brushSize = restoredBrush;
      if (window.StudioUI?.syncCtxBar) window.StudioUI.syncCtxBar();
    }
  }

  // UX-014/016: Session memory — save/restore with category filtering.
  // Save is wired to four triggers (debounced autosave on param change +
  // visibilitychange-hidden + pagehide + beforeunload). The unload-family
  // events are individually unreliable — beforeunload doesn't fire on
  // mobile background, tab kill by Chrome's memory manager, bfcache
  // navigation, browser crash, or OS-level process termination — so the
  // debounced autosave acts as the safety net that catches everything
  // the unload events miss.
  let _quotaWarningShown = false;
  let _sessionSaveTimer = null;

  // The revision the browser last saw. Sent with every write so a stale tab
  // cannot overwrite a newer snapshot: the server refuses with 409 and this
  // view re-reads instead of winning by arriving last.
  let _sessionRevision = 0;

  // THE ORDERING GATE (AR4.4). Session writes carry `document_id`, and
  // `documentIdentity()` MINTS one on demand when the canvas has none -- so a
  // write that lands before recovery has been considered replaces the pointer
  // to the owner's work with a blank canvas nobody asked for. Measured:
  //
  //     stored before restart   6de566...  canvas_revision 3
  //     stored after restart    31523e...  canvas_revision 0
  //
  // Writes therefore stay off until StudioDocs has established the active
  // document, which it does only after recovery resolves.
  let _restoredIdentity = null;
  let _sessionWritesEnabled = false;
  window._studioEnableSessionWrites = function () { _sessionWritesEnabled = true; };

  function _saveSession(_event, _isRetry) {
    if (!_sessionWritesEnabled) return;
    const on = document.getElementById("toggleRememberSession")?.classList.contains("on") ?? false;
    if (!on) return;
    const params = _getSessionParams(); // Only save enabled categories
    const data = _readParamsFromDOM(params);
    // THE SERVER IS CANONICAL. AR4.3, owner decision.
    //
    // This used to write `localStorage`, which is scoped to an ORIGIN --
    // and Studio takes an ephemeral port, so every restart is a new origin
    // with an empty store. The feature worked perfectly and appeared broken,
    // because what it wrote sat at an address nothing would visit again.
    // Saved Defaults survived the same restart precisely because they were
    // already server-side.
    //
    // Fire-and-forget: a failed session write must never interrupt what the
    // owner is doing. A 409 means another view moved the session on, and the
    // right response is to take its revision and let the next debounce
    // carry the current state forward.
    const identity = (window.StudioCore && window.StudioCore.documentIdentity)
      ? window.StudioCore.documentIdentity() : null;
    API.generate({
      action: "save_session",
      session_data: data,
      base_revision: _sessionRevision,
      ...(identity ? {document_id: identity.document_id,
                      canvas_revision: identity.revision} : {}),
    }).then((resp) => {
      const rev = resp && resp.settings && resp.settings.session_revision;
      if (typeof rev === "number") _sessionRevision = rev;
    }).catch((e) => {
      if (String(e).includes("409")) {
        // Another write landed first -- usually this page's own: the
        // debounced save and the tab-hidden save can be in flight together on
        // the same revision. Take the stored revision and send the current
        // state once more. This used to set the revision to 0, which the
        // server refuses too, so every later write failed and the session
        // silently stopped saving until a reload.
        console.warn("[Studio] Session moved on; re-reading its revision.");
        API.generate({action: "load_session"}).then((r) => {
          const rev = r && r.settings && r.settings.session_revision;
          if (typeof rev === "number") _sessionRevision = rev;
          if (!_isRetry) _saveSession(null, true);
        }).catch(() => { /* the next debounce tries again */ });
      } else {
        console.warn("[Studio] Session save failed:", e);
      }
    });
    try {
      // Legacy mirror REMOVED: keeping a second copy is how two stores drift
      // and how a stale browser snapshot later overwrites good server state.
      localStorage.removeItem("studio-session-data");
    } catch (e) {
      console.warn("[Studio] Session save failed:", e);
      // QuotaExceededError surfaces with different DOMException names
      // across browsers ('QuotaExceededError' in Chrome/Safari,
      // 'NS_ERROR_DOM_QUOTA_REACHED' in Firefox). One-shot toast — the
      // autosave fires often enough that we'd spam without the guard.
      if (!_quotaWarningShown && e?.name && /quota/i.test(e.name)) {
        _quotaWarningShown = true;
        try {
          showToast(
            _i18n(
              "toast.session.quota",
              "Session memory full — last session not saved. Clear browser storage to keep using Remember Last Session.",
            ),
            "error",
          );
        } catch (_) {}
      }
    }
  }

  // Debounced autosave: 2s of idle is short enough that a crash loses
  // little, long enough that typing in the prompt box doesn't hammer
  // localStorage on every keystroke.
  function _scheduleSessionSave() {
    if (_sessionSaveTimer) clearTimeout(_sessionSaveTimer);
    _sessionSaveTimer = setTimeout(_saveSession, 2000);
    // The Generate panel is part of the DOCUMENT, not just the session: a
    // tab snapshot carries `genPanel`, so a prompt the owner typed is theirs
    // to lose too. Canvas recovery has no way to see a keystroke -- nothing
    // about it bumps a canvas revision or ends a stroke -- so the same
    // signal that persists the session tells recovery as well. AR4.6.
    //
    // Debounced by the recovery module rather than captured per keystroke:
    // typing is the one case where an "action" has no clean end.
    if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
  }

  async function _loadSession() {
    const on = document.getElementById("toggleRememberSession")?.classList.contains("on") ?? false;
    if (!on) return false;
    try {
      let data = null;
      // THE SERVER FIRST, always. It is canonical, it survives an ephemeral
      // port, a different browser origin and a different browser profile.
      const resp = await API.generate({action: "load_session"});
      const s = (resp && resp.settings) || {};
      if (typeof s.session_revision === "number") _sessionRevision = s.session_revision;
      // Kept for recovery: which document the owner was last looking at.
      if (s.document_id) {
        _restoredIdentity = { document_id: s.document_id,
                              revision: s.canvas_revision | 0 };
      }
      if (s.session_present && s.session && Object.keys(s.session).length) {
        data = s.session;
      } else {
        // ONE-TIME, BEST-EFFORT MIGRATION for a tester who happens to be on
        // the same origin as before this change. Only when the server has
        // nothing: an existing server snapshot always wins, so an old browser
        // copy can never overwrite newer state. Uploaded once, then removed
        // locally so there is exactly one canonical store afterwards.
        //
        // A new ephemeral origin cannot see the old origin's copy. That is
        // expected, is not an error, and must not block startup.
        const raw = localStorage.getItem("studio-session-data");
        const legacy = raw ? JSON.parse(raw) : null;
        if (legacy && Object.keys(legacy).length) {
          console.log("[Studio] Migrating a legacy browser session to the server.");
          await API.generate({
            action: "save_session", session_data: legacy, base_revision: 0,
          }).catch(() => {});
          try { localStorage.removeItem("studio-session-data"); } catch (_) {}
          data = legacy;
        }
      }
      if (data && Object.keys(data).length > 0) {
        // Merge session over whatever Defaults previously loaded so new
        // Canvas tabs (via _studioReapplyDefaults) see the combined state:
        // Defaults for unchecked categories + Session for checked. Without
        // the merge, switching tabs would surface only the session-tracked
        // params and silently revert the rest to factory.
        _resolvedDefaults = { ...(_resolvedDefaults || {}), ...data };
        _applyDefaults(data);
        // Did the session actually put a checkpoint back? Read off the
        // dropdown, so a saved model that no longer exists does not count.
        window._studioSessionRestoredModel = !!data.paramModel
          && document.getElementById("paramModel")?.value === String(data.paramModel);
        console.log("[Studio] Restored session:", Object.keys(data).length, "params");
        return true;
      }
    } catch (e) {
      console.warn("[Studio] Session load failed:", e);
    }
    return false;
  }

  // Re-apply the most recently resolved defaults to the current DOM.
  // No network — used by studio-docs.js when opening a new Canvas tab so
  // the user's defaults apply to fresh documents.
  // Returns true if defaults were applied, false if nothing cached yet.
  window._studioReapplyDefaults = function () {
    if (!_resolvedDefaults || !Object.keys(_resolvedDefaults).length) return false;
    _applyDefaults(_resolvedDefaults);
    return true;
  };

  // Auto-save session on page unload. Three event handlers, not one —
  // each event misses in different scenarios:
  //   beforeunload   — desktop browser close / navigation; suppressed on
  //                    mobile background, tab kill, bfcache, crashes
  //   pagehide       — fires reliably across bfcache + most close paths
  //   visibilitychange to hidden — fires when tab is backgrounded,
  //                    catches mobile and Chrome memory-manager kills
  // The save is idempotent so multiple events firing in sequence is fine.
  window.addEventListener("beforeunload", _saveSession);
  window.addEventListener("pagehide", _saveSession);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") _saveSession();
  });

  // Debounced autosave on param change. The unload handlers above are the
  // happy-path persistence; this is the safety net that catches outright
  // crashes and OS-level kills. Each tracked element fires the same
  // debounced save, so 2s after the user stops editing the session is
  // written regardless of how the page ultimately closes.
  for (const [id, type] of DEFAULTS_PARAMS) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (type === "check" || type === "on" || type === "active" || type === "open") {
      // Class-toggle controls fire click in their own handlers; we listen
      // on the same event so we run after the toggle has flipped.
      el.addEventListener("click", _scheduleSessionSave);
    } else if (type === "checkbox") {
      el.addEventListener("change", _scheduleSessionSave);
    } else {
      // Text inputs / selects: input covers typing, change covers select
      // and lost-focus commit. Both are needed; input alone misses select
      // dropdowns that don't fire input.
      el.addEventListener("input", _scheduleSessionSave);
      el.addEventListener("change", _scheduleSessionSave);
    }
  }

  document.getElementById("checkUpdateBtn")?.addEventListener("click", async () => {
    const btn = document.getElementById("checkUpdateBtn");
    const status = document.getElementById("updateCheckStatus");
    if (btn) btn.disabled = true;
    if (status) status.textContent = "Checking...";
    try {
      const data = await API.checkUpdate();
      if (data.error) { showToast(data.offline ? "Offline — cannot check for updates" : data.error, "error"); if (status) status.textContent = ""; }
      else if (data.update_available) { UpdateBanner.show(data); if (status) status.textContent = ""; }
      else { showToast(I18N.t("toast.studioUpToDate", "Forge Studio is up to date"), "success"); if (status) status.textContent = I18N.t("status.upToDate", "Up to date"); }
    } catch (e) { showToast(I18N.t("toast.updateCheckFailed", "Update check failed: {error}", {error: e.message}), "error"); if (status) status.textContent = ""; }
    if (btn) btn.disabled = false;
  });
  document.getElementById("saveDefaults")?.addEventListener("click", async () => {
    try {
      await saveDefaults();
      showToast(_i18n("toast.defaults.saved", "Workflow defaults saved"), "success");
    } catch (e) {
      console.warn("[Studio] Server defaults save failed:", e);
      showToast(_i18n("toast.defaults.failed", "Workflow defaults could not be saved"), "error");
    }
  });
  document.getElementById("resetDefaults")?.addEventListener("click", () => {
    API.generate({ action: "delete_defaults" }).catch(() => {});
    showToast(_i18n("toast.defaults.cleared", "Defaults cleared — reload for factory settings"), "info");
  });

  // After defaults/session restore the dropdowns hold the saved model/VAE/
  // TE, but Forge itself may have booted with only the bare checkpoint (the
  // external VAE/TE aren't persisted in config.json). One deferred sync
  // re-issues /studio/load_model so the actually-loaded components match
  // the restored UI. Debounced via setTimeout so the async VAE/TE dropdown
  // fetches have a chance to populate first, and coalesced so defaults +
  // session can't trigger two competing loads.
  let _componentRestoreTimer = null;

  function _scheduleRestoredComponentSync(reason = "session-restore") {
    if (_componentRestoreTimer) clearTimeout(_componentRestoreTimer);
    _componentRestoreTimer = setTimeout(async () => {
      _componentRestoreTimer = null;
      if (State.generating) return;
      if (typeof window.loadSelectedModelComponents !== "function") return;
      const model = document.getElementById("paramModel")?.value;
      if (!model) return;
      console.log("[Studio] Component restore queued:", reason);
      await window.loadSelectedModelComponents(reason);
      // Drop async-dropdown restore hints so a later refresh can't
      // resurrect a since-changed VAE/TE from a stale pending value.
      ["paramVAE", "paramTextEncoder"].forEach(id => {
        const el = document.getElementById(id);
        if (el) delete el.dataset.pendingValue;
      });
    }, 250);
  }

  // Expose for init() — priority documented in codex.js: Defaults loads
  // first as the baseline, Session overlays on top for whichever
  // categories the user opted in. Categories the user unchecked in
  // Session correctly inherit from Defaults this way; the previous
  // early-return form skipped Defaults entirely whenever a Session
  // existed, so unchecking a category dropped to factory instead.
  window._studioLoadDefaults = async function() {
    const hadDefaults = await loadDefaults();   // baseline (server-side, sets _resolvedDefaults)
    // AWAITED. The session is a server read now, and a floating promise here
    // would let the page finishinitialising against Saved Defaults and then
    // repaint from the session a moment later -- exactly the flicker-then-
    // change the deterministic order exists to prevent.
    const hadSession = await _loadSession();     // overlay (server-owned, canonical)
    // RECOVERY IS RESOLVED HERE, inside the awaited boot chain, between
    // reading the session and anything establishing a document. The session
    // read is what tells recovery WHICH restored document the owner was last
    // looking at, so it cannot run earlier; and StudioDocs must not mint a
    // blank document before it, so it cannot run later.
    if (window.StudioRecovery) {
      await window.StudioRecovery.resolve(_restoredIdentity);
      // A skipped recovery used to tell the owner NOTHING -- it logged to the
      // console and stopped, and the console is not where somebody who just
      // lost a painting looks. `resolve` raises a toast itself when it can;
      // this drains the ones it could not, because at boot the toast surface
      // may not exist yet and a notice that vanishes is the silence again.
      try {
        for (const notice of (window.StudioRecovery.takeNotices?.() || [])) {
          showToast(notice.message, notice.kind);
        }
      } catch (error) {
        console.warn("[Studio] recovery notice could not be shown", error);
      }
    }
    // Only sync when something was actually restored — otherwise we'd issue
    // a needless model reload (and "Loading model…" flash) on every cold
    // boot. Session wins over defaults, so a single sync after both run is
    // enough; tab switches never reach here (they use _studioReapplyDefaults).
    if (hadDefaults || hadSession) {
      console.log("[Studio] Restoring AI components from session/defaults");
      _scheduleRestoredComponentSync("session-restore");
    }
    // Reported back to init() for first-run detection: a fresh install has
    // neither server defaults nor a saved session.
    return hadDefaults || hadSession;
  };

  // AD slot checkboxes — slots 2/3 bodies are enable-gated on them
  document.querySelectorAll(".ad-slot-check").forEach(check => {
    check.addEventListener("click", (e) => {
      e.stopPropagation();
      check.classList.toggle("checked");
      _syncEnableGates();
    });
  });

  // Upscale refine checkbox — gates the img2img refine pass and
  // reveals the refine-only controls (Steps/Denoise, Run ADetailer)
  document.getElementById("checkUpscaleRefine")?.addEventListener("click", (e) => {
    e.stopPropagation();
    e.currentTarget.classList.toggle("checked");
    _syncUpscaleADState();
    _syncEnableGates();
  });

  // Upscale AD checkbox — gates AD during the refine pass
  document.getElementById("checkUpscaleAD")?.addEventListener("click", (e) => {
    e.stopPropagation();
    e.currentTarget.classList.toggle("checked");
  });

  _syncUpscaleADState();

  // CN unit checkboxes — unit 2's body is enable-gated on its check
  document.querySelectorAll(".cn-unit-check").forEach(check => {
    check.addEventListener("click", (e) => {
      e.stopPropagation();
      check.classList.toggle("checked");
      _syncEnableGates();
    });
  });

  // Context bar — now handled by ctx-scrub system in canvas-ui.js

  // Keyboard shortcuts — Generate and Save Canvas are remappable actions
  // dispatched by the shortcuts.js registry (registered below). Escape
  // interrupt stays fixed here; it is reserved and never remappable.
  document.addEventListener("keydown", e => {
    // Escape = Interrupt
    if (e.key === "Escape" && State.generating) { API.interrupt(); }
    // Ctrl+Z / Ctrl+Shift+Z handled by canvas-ui.js — not duplicated here
  });

  // Remappable app actions. Handlers return true when they consumed the
  // event (the registry then calls preventDefault) and false for a no-op.
  window.Shortcuts?.registerHandler("app.generate", () => {
    doGenerate();
    return true;
  });

  // Prompt weight shortcuts — modifier bindings, active inside text fields
  // by design (allowInTyping + a required modifier passes the dispatch
  // guard, same as Ctrl+Enter). Handlers no-op outside prompt surfaces so
  // plain inputs keep their native Ctrl+Arrow behavior.
  const _promptWeight = (delta) => {
    const el = document.activeElement;
    if (!_isPromptSurface(el)) return false;
    return _adjustPromptWeight(el, delta);
  };
  window.Shortcuts?.registerHandler("prompt.weight-up", () => _promptWeight(0.1));
  window.Shortcuts?.registerHandler("prompt.weight-down", () => _promptWeight(-0.1));
  window.Shortcuts?.registerHandler("prompt.weight-up-fine", () => _promptWeight(0.05));
  window.Shortcuts?.registerHandler("prompt.weight-down-fine", () => _promptWeight(-0.05));
  window.Shortcuts?.registerHandler("app.saveCanvas", () => {
    document.getElementById("layerSave")?.click();
    return true;
  });
  window.Shortcuts?.registerHandler("app.sendNewestToCanvas", () => {
    const img = _pickOutputSource(0);
    if (!img) return false;
    const entry = State.sessionEntries[0] || {};
    displayOnCanvas(img, {
      newLayer: true,
      layerName: "Output",
      undoLabel: "Send to canvas",
      floatPath: entry.floatPath || "",
      maskPath: entry.maskPath || "",
      floatStats: entry.floatStats || null,
      contentHash: entry.contentHash || "",
    });
    showToast(_i18n("toast.newestToCanvas", "Newest output → canvas"), "success");
    return true;
  });

  // Keyboard Shortcuts settings UI (group markup lives in index.html;
  // rows are rendered by the registry so custom bindings show live state).
  window.Shortcuts?.renderSettings?.();
  document.addEventListener("i18n:change", () => window.Shortcuts?.renderSettings?.());

  // Update dimensions + resize canvas engine when width/height change
  ["paramWidth", "paramHeight"].forEach(id => {
    document.getElementById(id)?.addEventListener("change", () => {
      // A BATCH RESIZES ONCE, AT ITS TAIL. AR4.5.
      //
      // Width and height are written as two separate fields, and this handler
      // reads BOTH inputs -- so on the first of the two writes it resized the
      // canvas to NEW-width x OLD-height and resampled every layer to a size
      // that is neither document's. Measured: a crisp rectangle of exactly
      // 20000 opaque pixels came back as 20400 after one tab switch, and the
      // damage was written back into the document, so it compounded.
      //
      // `applyWorkflowState` already performed one correct resize at its tail;
      // these handlers simply got there first and left it a no-op. Yielding to
      // it costs nothing, because it now performs this handler's full sync too.
      if (window.StudioWorkflowState
          && typeof window.StudioWorkflowState.isApplyingBatch === "function"
          && window.StudioWorkflowState.isApplyingBatch()) {
        return;
      }
      const w = parseInt(document.getElementById("paramWidth")?.value) || 768;
      const h = parseInt(document.getElementById("paramHeight")?.value) || 768;
      StatusBar.setDimensions(w, h);
      if (window.StudioCore) {
        window.StudioCore.resizeCanvas(w, h);
        // Trigger immediate visual update
        if (window.StudioUI) {
          window.StudioUI.syncCanvasToViewport();
          window.StudioCore.zoomFit();
          window.StudioUI.updateStatus();
          window.StudioUI.redraw();
        }
      }
      // Update canvas status display
      const cs = document.getElementById("canvasStatus");
      if (cs) cs.innerHTML = `${w} &times; ${h} &ensp; ${Math.round((window.StudioCore?.state?.zoom?.scale || 1) * 100)}%`;
    });
  });

  // Width/height swap — flips the two dimensions in place. Independent of
  // the aspect-ratio presets, works for any custom size, and never triggers
  // generation. e.g. 832×1216 → 1216×832.
  document.getElementById("swapWH")?.addEventListener("click", () => {
    if (State.generating) return;
    const wEl = document.getElementById("paramWidth");
    const hEl = document.getElementById("paramHeight");
    if (!wEl || !hEl) return;
    const w = parseInt(wEl.value) || 0;
    const h = parseInt(hEl.value) || 0;
    if (!w || !h || w === h) return;
    wEl.value = h;
    hEl.value = w;
    // Reuse the existing change pipeline (canvas resize + status); the
    // listener reads both inputs, so one dispatch is enough.
    wEl.dispatchEvent(new Event("change"));
    // Keep the AR orientation buttons in step with the flipped orientation.
    if (window._syncARToSize) window._syncARToSize(h, w);
  });

  // ---- AR System: base size + ratio + orientation ----

  // Current AR state
  let arBase = 768;
  let arRatioW = 1, arRatioH = 1;

  function applyAR() {
    if (State.generating) return; // Block AR changes during generation
    // arBase is the short side. Compute long side from ratio.
    const ratioMax = Math.max(arRatioW, arRatioH);
    const ratioMin = Math.min(arRatioW, arRatioH);
    let shortSide = arBase;
    let longSide = Math.round(arBase * ratioMax / ratioMin);
    // Determine orientation from current width/height
    const curW = parseInt(document.getElementById("paramWidth")?.value) || 768;
    const curH = parseInt(document.getElementById("paramHeight")?.value) || 768;
    const isPortrait = curH > curW;
    let w, h;
    if (arRatioW === arRatioH) {
      w = shortSide; h = shortSide;
    } else if (isPortrait) {
      w = shortSide; h = longSide;
    } else {
      w = longSide; h = shortSide;
    }
    // Round to nearest 8
    w = Math.round(w / 8) * 8;
    h = Math.round(h / 8) * 8;
    document.getElementById("paramWidth").value = w;
    document.getElementById("paramHeight").value = h;
    StatusBar.setDimensions(w, h);
    if (window.StudioCore) {
      window.StudioCore.saveStructuralUndo("Aspect ratio");
      window.StudioCore.resizeCanvas(w, h);
      if (window.StudioUI) {
        window.StudioUI.syncCanvasToViewport();
        window.StudioCore.zoomFit();
        window.StudioUI.updateStatus();
        window.StudioUI.redraw();
      }
    }
    _updateHiresWarning();
  }

  /** Sync AR base and ratio button highlights to match given dimensions. */
  function _syncARToSize(w, h) {
    var shortSide = Math.min(w, h);
    var bases = [512, 640, 768, 896, 1024];
    var bestBase = bases.reduce(function(best, b) { return Math.abs(b - shortSide) < Math.abs(best - shortSide) ? b : best; });
    arBase = bestBase;
    document.querySelectorAll("#arBaseButtons [data-base]").forEach(function(b) {
      b.classList.toggle("active", parseInt(b.dataset.base) === bestBase);
    });
    var longSide = Math.max(w, h);
    var actualRatio = longSide / shortSide;
    var ratios = [
      { label: "1:1", val: 1 }, { label: "5:4", val: 5/4 }, { label: "4:3", val: 4/3 },
      { label: "3:2", val: 3/2 }, { label: "16:9", val: 16/9 }, { label: "2:1", val: 2 },
      { label: "2.39:1", val: 2.39 }
    ];
    var bestRatio = ratios.reduce(function(best, r) { return Math.abs(r.val - actualRatio) < Math.abs(best.val - actualRatio) ? r : best; });
    var parts = bestRatio.label.split(":").map(Number);
    arRatioW = parts[0]; arRatioH = parts[1];
    document.querySelectorAll("#arButtons [data-ar]").forEach(function(b) {
      b.classList.toggle("active", b.dataset.ar === bestRatio.label);
    });
  }
  // Expose for displayOnCanvas and load handlers
  window._syncARToSize = _syncARToSize;

  // ---- AR Randomize (backend-driven, per-image) ----
  // Pool state: which bases/ratios are eligible for randomization
  // Default: only the currently active selection is in the pool
  let arBasePool = new Set([512, 640, 768, 896, 1024]);
  let arRatioPool = new Set(["1:1", "5:4", "4:3", "3:2", "16:9", "2:1", "2.39:1"]);

  // Sync Sets → hidden inputs (for session save)
  function _syncPoolsToDOM() {
    const bp = document.getElementById("arBasePoolData");
    const rp = document.getElementById("arRatioPoolData");
    if (bp) bp.value = JSON.stringify([...arBasePool]);
    if (rp) rp.value = JSON.stringify([...arRatioPool]);
  }

  // Sync hidden inputs → Sets (for session restore)
  function _syncPoolsFromDOM() {
    try {
      const bp = document.getElementById("arBasePoolData");
      if (bp && bp.value) {
        const arr = JSON.parse(bp.value);
        if (Array.isArray(arr) && arr.length > 0) {
          arBasePool = new Set(arr.map(Number));
        }
      }
      const rp = document.getElementById("arRatioPoolData");
      if (rp && rp.value) {
        const arr = JSON.parse(rp.value);
        if (Array.isArray(arr) && arr.length > 0) {
          arRatioPool = new Set(arr);
        }
      }
    } catch(e) {
      console.warn("[Studio] Pool restore failed:", e);
    }
    _syncPoolVisuals();
  }

  function _isRandMode(type) {
    if (type === "base") return document.getElementById("arRandBase")?.checked;
    if (type === "ratio") return document.getElementById("arRandRatio")?.checked;
    return false;
  }

  function _syncPoolVisuals() {
    // Base buttons: multi-select pool indicators when randomize is on
    const randBase = _isRandMode("base");
    document.querySelectorAll("#arBaseButtons [data-base]").forEach(b => {
      const val = parseInt(b.dataset.base);
      if (randBase) {
        const inPool = arBasePool.has(val);
        b.classList.toggle("in-pool", inPool);
        b.classList.toggle("dimmed", !inPool);  // B-001
        b.classList.remove("active");
      } else {
        b.classList.remove("in-pool", "dimmed");
        b.classList.toggle("active", val === arBase);
      }
    });

    // Ratio buttons: multi-select pool indicators when randomize is on
    const randRatio = _isRandMode("ratio");
    const randOrient = document.getElementById("arRandOrientation")?.checked;
    document.querySelectorAll("#arButtons [data-ar]").forEach(b => {
      const ar = b.dataset.ar;
      if (randRatio) {
        const inPool = arRatioPool.has(ar);
        b.classList.toggle("in-pool", inPool);
        b.classList.toggle("dimmed", !inPool);  // B-002
        b.classList.remove("active");
      } else {
        b.classList.remove("in-pool", "dimmed");
        const parts = ar.split(":").map(Number);
        b.classList.toggle("active", parts[0] === arRatioW && parts[1] === arRatioH);
      }
      // Orientation randomize: replace colon with ↔ to indicate either orientation
      if (randOrient && ar !== "1:1") {
        const base = b.textContent.replace(" \u21c4", "").replace("\u21c4", ":");
        b.textContent = base.replace(":", "\u21c4");
      } else if (b.textContent.includes("\u21c4")) {
        b.textContent = b.textContent.replace("\u21c4", ":");
      }
    });

    // Toggle randomize row styling
    const anyRand = _isRandMode("base") || _isRandMode("ratio") ||
                    document.getElementById("arRandOrientation")?.checked;
    document.getElementById("arRandomizeRow")?.classList.toggle("ar-rand-active", anyRand);

    // Keep hidden inputs in sync for session save
    _syncPoolsToDOM();
  }

  // Randomize checkbox change handlers — switch button mode
  ["arRandBase", "arRandRatio", "arRandOrientation"].forEach(id => {
    document.getElementById(id)?.addEventListener("change", () => {
      _syncPoolVisuals();
    });
  });

  // Override base button behavior: single-select (normal) vs multi-select (pool)
  document.getElementById("arBaseButtons")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-base]");
    if (!btn) return;
    const val = parseInt(btn.dataset.base);
    if (_isRandMode("base")) {
      // Pool toggle mode
      if (arBasePool.has(val)) {
        if (arBasePool.size > 1) arBasePool.delete(val);  // keep at least one
      } else {
        arBasePool.add(val);
      }
      _syncPoolVisuals();
    } else {
      // Normal single-select
      arBase = val;
      document.querySelectorAll("#arBaseButtons [data-base]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      applyAR();
    }
  });

  // Override ratio button behavior: single-select vs multi-select
  document.getElementById("arButtons")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-ar]");
    if (!btn) return;
    const ar = btn.dataset.ar;
    if (_isRandMode("ratio")) {
      // Pool toggle mode
      if (arRatioPool.has(ar)) {
        if (arRatioPool.size > 1) arRatioPool.delete(ar);
      } else {
        arRatioPool.add(ar);
      }
      _syncPoolVisuals();
    } else {
      // Normal single-select
      const parts = ar.split(":").map(Number);
      // FR-004: Re-clicking the active ratio swaps portrait/landscape
      if (parts[0] === arRatioW && parts[1] === arRatioH && arRatioW !== arRatioH) {
        // Trigger swap
        const wEl = document.getElementById("paramWidth");
        const hEl = document.getElementById("paramHeight");
        if (wEl && hEl) {
          const tmp = wEl.value; wEl.value = hEl.value; hEl.value = tmp;
          const w = parseInt(wEl.value), h = parseInt(hEl.value);
          StatusBar.setDimensions(w, h);
          // Label reflects resulting orientation
          const sep = document.getElementById("arRandOrientation")?.checked ? "\u21c4" : ":";
          btn.textContent = (h > w) ? parts[1] + sep + parts[0] : parts[0] + sep + parts[1];
          if (window.StudioCore) {
            window.StudioCore.saveStructuralUndo("Aspect ratio");
            window.StudioCore.resizeCanvas(w, h);
            if (window.StudioUI) {
              window.StudioUI.syncCanvasToViewport();
              window.StudioCore.zoomFit();
              window.StudioUI.updateStatus();
              window.StudioUI.redraw();
            }
          }
        }
        return;
      }
      arRatioW = parts[0];
      arRatioH = parts[1];
      document.querySelectorAll("#arButtons [data-ar]").forEach(b => {
        b.classList.remove("active");
      });
      btn.textContent = ar; // Reset this button to canonical on fresh select
      btn.classList.add("active");
      applyAR();
    }
  });

  // Build AR config for generation request
  function getARConfig() {
    const randBase = document.getElementById("arRandBase")?.checked || false;
    const randRatio = document.getElementById("arRandRatio")?.checked || false;
    const randOrient = document.getElementById("arRandOrientation")?.checked || false;
    if (!randBase && !randRatio && !randOrient) return null;
    return {
      ar_rand_base: randBase,
      ar_rand_ratio: randRatio,
      ar_rand_orientation: randOrient,
      ar_base_pool: randBase ? [...arBasePool] : [],
      ar_ratio_pool: randRatio ? [...arRatioPool] : [],
    };
  }
  window.getARConfig = getARConfig;

  // HiRes warning: update when dimensions or scale change
  ["paramWidth", "paramHeight", "paramHrScale"].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.addEventListener("change", _updateHiresWarning);
  });

  // Reset canvas — rebuild engine state to a clean baseline. Prior
  // behavior just clear-rect'd the existing layer canvases, which left
  // the layer stack, undo/redo stacks, regions, masks, transform, and
  // selection lying around. Now the single Core.resetCanvasState helper
  // rebuilds everything; the button only orchestrates dimensions and
  // post-reset UI refresh.
  //
  // Dimension priority per handoff: Saved Defaults > Last Session
  // baseline > factory 768. Both saved-defaults and session-restore
  // populate _resolvedDefaults at boot, so reading paramWidth/Height
  // off that cached object covers the first two cases. _resolvedDefaults
  // is undefined on a totally fresh install with no session toggle, in
  // which case we fall through to the factory size.
  document.getElementById("clearCanvas")?.addEventListener("click", () => {
    if (State.generating) return;
    const Core = window.StudioCore;
    if (!Core) return;

    let targetW = 768, targetH = 768;
    if (_resolvedDefaults && _resolvedDefaults.paramWidth && _resolvedDefaults.paramHeight) {
      targetW = parseInt(_resolvedDefaults.paramWidth) || 768;
      targetH = parseInt(_resolvedDefaults.paramHeight) || 768;
    } else {
      // No saved baseline at all — fall back to the current paramWidth/
      // Height inputs (the user's working session) so a Reset on a
      // 1024-wide doc doesn't surprise-shrink to 768.
      const wEl = document.getElementById("paramWidth");
      const hEl = document.getElementById("paramHeight");
      if (wEl && hEl) {
        targetW = parseInt(wEl.value) || 768;
        targetH = parseInt(hEl.value) || 768;
      }
    }

    Core.resetCanvasState({ width: targetW, height: targetH });

    // Sync the param inputs back to the dimensions we just locked in
    // (resetCanvasState may have triggered a resizeCanvas).
    const wEl = document.getElementById("paramWidth");
    const hEl = document.getElementById("paramHeight");
    if (wEl) wEl.value = targetW;
    if (hEl) hEl.value = targetH;

    // UI refresh: layer panel, history panel, region panel.
    const UI = window.StudioUI;
    if (UI) {
      UI.renderLayerPanel?.();
      UI.renderHistoryPanel?.();
      UI.renderRegionPanel?.();
      UI.syncCanvasToViewport?.();
    }

    // WebGL preview re-upload after the layer stack rebuild. The
    // version bump in resetCanvasState already invalidates its
    // cache, but call markPixelsDirty explicitly so the texture
    // refresh kicks off on the next frame instead of waiting for
    // the next user input.
    const WGL = window.StudioCanvasWebGLPreview;
    if (WGL && typeof WGL.markPixelsDirty === "function") WGL.markPixelsDirty();

    Core.zoomFit?.();
    Core.composite();
    if (UI && UI.redraw) UI.redraw();

    // Persist the cleared canvas into the active StudioDocs tab so
    // switching tabs doesn't resurrect the pre-reset pixels.
    window.StudioDocs?.saveActiveDoc?.();

    showToast(I18N.t("toast.canvasCleared", "Canvas cleared"), "info");
  });

  // --- Load Image button ---
  document.getElementById("loadImageBtn")?.addEventListener("click", () => {
    document.getElementById("loadImageInput")?.click();
  });
  document.getElementById("loadImageInput")?.addEventListener("change", e => {
    // Backend-decoded so the browser's image decode can't bake the
    // display ICC into the layer pixels (see _importLocalImageFile).
    const file = e.target.files?.[0];
    if (file && /\.psd$/i.test(file.name)) {
      window.StudioUI?.openPSD?.(file);
    } else if (file && file.type.startsWith("image/")) {
      _importLocalImageFile(file, { undoLabel: "Load image", layerName: "Loaded", verb: "Loaded" });
    }
    e.target.value = "";
  });

  // --- Smoothing slider — now handled by ctx-scrub in canvas-ui.js ---

  // ControlNet uploads, sources and previews are bound by ControlNetPanel
  // (CN1), beside its request field.
}


// ═══════════════════════════════════════════
// EXTENSION BRIDGE — Frontend
// ═══════════════════════════════════════════

const ExtensionBridge = {
  manifest: [],
  _disabled: new Set(),

  async load() {
    const container = document.getElementById("extensionsContent");
    const loading = document.getElementById("extLoading");

    // Restore disabled state
    try {
      const saved = JSON.parse(localStorage.getItem("studio-ext-disabled") || "[]");
      saved.forEach(n => this._disabled.add(n));
    } catch(e) {}

    try {
      const resp = await fetch(API.base + "/studio/extensions");
      this.manifest = await resp.json();
    } catch (e) {
      console.warn("[Studio] Extension manifest fetch failed:", e);
      if (loading) loading.textContent = _i18n("toast.extensions.loadFailed", "Could not load extensions");
      return;
    }

    this._renderExtensionsTab();
    this._renderSettingsToggles();
    console.log(`[Studio] Extension bridge: ${this.manifest.length} extensions, ${this._disabled.size} disabled`);
  },

  _renderExtensionsTab() {
    const container = document.getElementById("extensionsContent");
    const enabled = this.manifest.filter(ext => !this._disabled.has(ext.name));

    if (!enabled.length) {
      container.innerHTML = this.manifest.length
        ? '<div class="ext-empty">All extensions disabled — enable them in Settings</div>'
        : '<div class="ext-empty">No bridgeable extensions found</div>';
      return;
    }

    container.innerHTML = "";
    for (const ext of enabled) {
      const group = document.createElement("div");
      group.className = "ext-group";
      group.dataset.extName = ext.name;
      const titleDisplay = ext.blueprint?.icon
        ? `${ext.blueprint.icon} ${ext.blueprint.title || ext.title}`
        : ext.title;
      group.innerHTML = `
        <div class="ext-group-header">
          <span>${titleDisplay}</span>
          <span class="ext-chevron">&#9654;</span>
        </div>
        <div class="ext-group-body">${this._renderControls(ext)}</div>
      `;
      group.querySelector(".ext-group-header").addEventListener("click", () => {
        group.classList.toggle("open");
      });
      container.appendChild(group);

      // WP-L3: extension panels are layout blocks. Re-registration with
      // the freshly rendered element replaces the previous one, so a
      // re-render can't leave a duplicate of a block that was moved to a
      // zone or hidden.
      LayoutBlocks.register("ext-" + LayoutManager.slugify(ext.name), group, {
        label: ext.title || ext.name,
        canHide: true,
        home: "ext",
      });

      // Blueprint path vs AutoBridge path
      if (ext.blueprint) {
        this._wireBlueprintDependencies(group, ext);
        this._initHooks(ext, group); // async, fire-and-forget
      } else {
        this._wireDependencies(group, ext);
      }

      // Bind accordion toggles inside the extension
      group.querySelectorAll(".ext-accordion-header").forEach(hdr => {
        hdr.addEventListener("click", () => {
          hdr.parentElement.classList.toggle("open");
        });
      });
    }

    // WP-L3: relocate re-rendered extension blocks per the active layout
    // map (no-op before the layout system finishes booting).
    if (window.LayoutManager?._ready) {
      LayoutManager.reapply({ lift: Customizer.active });
      if (Customizer.active) Customizer.refreshChrome();
    }
  },

  _renderSettingsToggles() {
    const container = document.getElementById("extToggles");
    if (!container || !this.manifest.length) {
      if (container) container.innerHTML = '<span class="setting-label">No extensions available</span>';
      return;
    }

    container.innerHTML = "";
    for (const ext of this.manifest) {
      const isOn = !this._disabled.has(ext.name);
      const row = document.createElement("div");
      row.className = "setting-row";
      row.innerHTML = `
        <span class="setting-label">${ext.title}</span>
        <div class="toggle-track ${isOn ? "on" : ""}" data-ext-name="${ext.name}">
          <div class="toggle-knob"></div>
        </div>
      `;
      row.querySelector(".toggle-track").addEventListener("click", (e) => {
        const track = e.currentTarget;
        const name = track.dataset.extName;
        if (this._disabled.has(name)) {
          this._disabled.delete(name);
          track.classList.add("on");
        } else {
          this._disabled.add(name);
          track.classList.remove("on");
        }
        localStorage.setItem("studio-ext-disabled", JSON.stringify([...this._disabled]));
        this._renderExtensionsTab();
      });
      container.appendChild(row);
    }
  },

  _renderControls(ext) {
    // Blueprint Bridge — explicit layout takes priority over everything
    if (ext.blueprint?.layout) {
      return this._renderBlueprintLayout(ext.blueprint.layout, ext);
    }

    // If we have an inferred layout tree, render it. Otherwise fall back to flat.
    if (ext.layout) {
      const treeHtml = this._renderTree(ext.layout, ext);
      // Emit hidden inputs for any controls NOT in the tree
      // (invisible sync inputs like preview_steps)
      const treeIndices = new Set();
      this._collectTreeIndices(ext.layout, treeIndices);
      let hiddenHtml = "";
      for (const c of (ext.controls || [])) {
        if (!treeIndices.has(c.index)) {
          hiddenHtml += `<input type="hidden" data-arg-index="${c.index}" value="${c.value ?? ""}">`;
        }
      }
      return treeHtml + hiddenHtml;
    }

    // Flat fallback — group containers for visibility-toggled controls
    const controls = ext.controls || [];
    const groups = ext.groups || [];
    let html = "";
    let openGroupId = null;

    for (const c of controls) {
      const gid = c.group;
      if (openGroupId !== null && openGroupId !== undefined && gid !== openGroupId) {
        html += "</div>";
        openGroupId = null;
      }
      if (gid != null && gid !== openGroupId) {
        const grp = groups.find(g => g.id === gid);
        const vis = grp ? grp.visible : true;
        html += `<div class="ext-vis-group" data-group-id="${gid}"${vis ? "" : ' style="display:none"'}>`;
        openGroupId = gid;
      }
      html += this._renderControlHTML(c);
    }
    if (openGroupId !== null && openGroupId !== undefined) {
      html += "</div>";
    }
    return html;
  },

  /** Collect all control indices present in a layout tree. */
  _collectTreeIndices(nodes, set) {
    for (const node of nodes) {
      if (node.index != null) {
        set.add(node.index);
      } else if (node.children) {
        this._collectTreeIndices(node.children, set);
      }
    }
  },

  /** Recursively render a layout tree into HTML. */
  _renderTree(nodes, ext) {
    return nodes.map(node => {
      // Leaf node — render the control
      if (node.index != null) {
        const c = (ext.controls || []).find(ctrl => ctrl.index === node.index);
        return c ? this._renderControlHTML(c) : "";
      }

      // Container node — render children recursively
      const inner = node.children ? this._renderTree(node.children, ext) : "";
      if (!inner) return "";

      switch (node.type) {
        case "accordion":
          return `<div class="ext-accordion${node.open ? " open" : ""}">
            <div class="ext-accordion-header">
              <span>${node.label || ""}</span>
              <span class="ext-accordion-chevron">&#9654;</span>
            </div>
            <div class="ext-accordion-body">${inner}</div>
          </div>`;

        case "row":
          return `<div class="ext-row">${inner}</div>`;

        case "column":
        case "group":
          // Visibility-toggled group
          if (node.group != null) {
            const vis = node.visible !== false;
            return `<div class="ext-vis-group" data-group-id="${node.group}"${vis ? "" : ' style="display:none"'}>${inner}</div>`;
          }
          // Labeled section
          if (node.label) {
            return `<div class="ext-section">
              <div class="ext-section-label">${node.label}</div>
              ${inner}
            </div>`;
          }
          // Unlabeled — pass through
          return inner;

        default:
          return inner;
      }
    }).join("");
  },

  /** Render a single control as HTML. */
  _renderControlHTML(c) {
    // Non-renderable types
    if (c.type === "state" || c.type === "html" || c.type === "markdown" ||
        c.type === "button" || c.type === "gallery" || c.type === "plot" ||
        c.type === "unknown") return "";

    // Invisible controls — hidden input for value collection
    if (!c.visible) {
      return `<input type="hidden" data-arg-index="${c.index}" value="${c.value ?? ""}">`;
    }

    const label = c.label || "";
    const idx = c.index;

    switch (c.type) {
      case "slider":
        return `<div class="ext-control">
          <div class="ext-control-label">${label}</div>
          <div class="ext-slider-row">
            <input type="range" data-arg-index="${idx}"
              min="${c.minimum ?? 0}" max="${c.maximum ?? 100}"
              step="${c.step ?? 1}" value="${c.value ?? 0}"
              oninput="this.nextElementSibling.textContent=this.value">
            <span class="ext-slider-val">${c.value ?? 0}</span>
          </div>
        </div>`;

      case "checkbox":
        return `<div class="ext-control">
          <div class="ext-control-checkbox">
            <input type="checkbox" id="ext_${idx}" data-arg-index="${idx}"
              ${c.value ? "checked" : ""}>
            <label for="ext_${idx}">${label}</label>
          </div>
        </div>`;

      case "dropdown": {
        const opts = (c.choices || []).map(ch => {
          const val = Array.isArray(ch) ? ch[0] : ch;
          const display = Array.isArray(ch) ? ch[1] : ch;
          const curVal = Array.isArray(c.value) ? c.value[0] : c.value;
          return `<option value="${val}" ${val === curVal ? "selected" : ""}>${display}</option>`;
        }).join("");
        return `<div class="ext-control">
          <div class="ext-control-label">${label}</div>
          <select data-arg-index="${idx}">${opts}</select>
        </div>`;
      }

      case "radio": {
        const radios = (c.choices || []).map((ch, i) => {
          const val = Array.isArray(ch) ? ch[0] : ch;
          const display = Array.isArray(ch) ? ch[1] : ch;
          const curVal = Array.isArray(c.value) ? c.value[0] : c.value;
          return `<label style="display:flex;align-items:center;gap:6px;padding:2px 0;cursor:pointer;font-size:11px;color:var(--text-2);">
            <input type="radio" name="ext_radio_${idx}" value="${val}"
              data-arg-index="${idx}" ${val === curVal ? "checked" : ""}
              style="accent-color:var(--accent);cursor:pointer;">
            ${display}
          </label>`;
        }).join("");
        return `<div class="ext-control">
          <div class="ext-control-label">${label}</div>
          ${radios}
        </div>`;
      }

      case "number":
        return `<div class="ext-control">
          <div class="ext-control-label">${label}</div>
          <input type="number" data-arg-index="${idx}"
            value="${c.value ?? 0}"
            ${c.minimum != null ? `min="${c.minimum}"` : ""}
            ${c.maximum != null ? `max="${c.maximum}"` : ""}
            ${c.step != null ? `step="${c.step}"` : ""}>
        </div>`;

      case "textbox":
        return `<div class="ext-control">
          <div class="ext-control-label">${label}</div>
          <input type="text" data-arg-index="${idx}"
            value="${c.value ?? ""}"
            ${c.placeholder ? `placeholder="${c.placeholder}"` : ""}>
        </div>`;

      default:
        return "";
    }
  },

  // ═══════════════════════════════════════════
  // BLUEPRINT BRIDGE — Layout, Dependencies, Hooks
  // ═══════════════════════════════════════════

  /** Render controls from a blueprint layout tree. */
  _renderBlueprintLayout(layout, ext) {
    let html = layout.map(node => this._renderBlueprintNode(node, ext)).join("");

    // Hidden inputs for args not explicitly in the layout
    const inLayout = new Set();
    this._collectBlueprintArgs(layout, inLayout);
    for (const c of (ext.controls || [])) {
      const rel = c.index - ext.args_from;
      if (!inLayout.has(rel)) {
        html += `<input type="hidden" data-arg-index="${c.index}" value="${c.value ?? ""}">`;
      }
    }

    // Hook target placeholder
    if (ext.blueprint?.hooks) {
      html += `<div class="ext-hook-target" data-ext-name="${ext.name}"></div>`;
    }
    return html;
  },

  /** Render a single blueprint layout node (recursive). */
  _renderBlueprintNode(node, ext) {
    // Control leaf — arg index is relative to extension
    if (node.arg != null) {
      const absIdx = ext.args_from + node.arg;
      const c = (ext.controls || []).find(ctrl => ctrl.index === absIdx);
      if (!c) return "";
      // Blueprint overrides probed values
      const merged = { ...c };
      if (node.label) merged.label = node.label;
      if (node.type && node.type !== "html") merged.type = node.type;
      if (node.min != null) merged.minimum = node.min;
      if (node.max != null) merged.maximum = node.max;
      if (node.step != null) merged.step = node.step;
      if (node.choices) merged.choices = node.choices;
      return this._renderControlHTML(merged);
    }

    // Container node
    const inner = (node.children || []).map(ch => this._renderBlueprintNode(ch, ext)).join("");

    switch (node.type) {
      case "section":
        return `<div class="ext-section"><div class="ext-section-label">${node.label || ""}</div>${inner}</div>`;
      case "row":
        return `<div class="ext-row">${inner}</div>`;
      case "accordion":
        return `<div class="ext-accordion${node.open ? " open" : ""}">
          <div class="ext-accordion-header"><span>${node.label || ""}</span><span class="ext-accordion-chevron">&#9654;</span></div>
          <div class="ext-accordion-body">${inner}</div>
        </div>`;
      case "group": {
        const vis = node.visible !== false;
        return `<div class="ext-vis-group" data-group-id="${node.id || ""}"${vis ? "" : ' style="display:none"'}>${inner}</div>`;
      }
      case "html":
        return `<div class="ext-control">${node.html || ""}</div>`;
      default:
        return inner;
    }
  },

  /** Collect all relative arg indices present in a blueprint layout tree. */
  _collectBlueprintArgs(nodes, set) {
    for (const node of nodes) {
      if (node.arg != null) set.add(node.arg);
      if (node.children) this._collectBlueprintArgs(node.children, set);
    }
  },

  /** Wire blueprint dependencies (relative arg indices, named group IDs). */
  _wireBlueprintDependencies(extElement, ext) {
    const deps = ext.blueprint?.dependencies;
    if (!deps?.length) return;

    for (const dep of deps) {
      const absIdx = ext.args_from + dep.trigger;
      const triggerEl = extElement.querySelector(`[data-arg-index="${absIdx}"]`);
      if (!triggerEl) continue;

      const applyEffects = () => {
        const val = triggerEl.type === "checkbox"
          ? (triggerEl.checked ? "true" : "false")
          : triggerEl.value;
        const fx = dep.effects?.[val];
        if (!fx) return;

        if (fx.show_groups) {
          for (const gid of fx.show_groups) {
            const g = extElement.querySelector(`[data-group-id="${gid}"]`);
            if (g) g.style.display = "";
          }
        }
        if (fx.hide_groups) {
          for (const gid of fx.hide_groups) {
            const g = extElement.querySelector(`[data-group-id="${gid}"]`);
            if (g) g.style.display = "none";
          }
        }
      };

      triggerEl.addEventListener("change", applyEffects);
      applyEffects(); // apply initial state
    }
  },

  /** Load and initialize hooks module for a blueprinted extension. */
  async _initHooks(ext, groupElement) {
    const hooksUrl = ext.blueprint?.hooks_url;
    if (!hooksUrl) return;

    try {
      const module = await import(hooksUrl);
      const hooks = module.default;
      if (!hooks) return;

      // Build control map: relative arg index → DOM element
      const controlMap = {};
      for (const c of (ext.controls || [])) {
        const rel = c.index - ext.args_from;
        const el = groupElement.querySelector(`[data-arg-index="${c.index}"]`);
        if (el) controlMap[rel] = el;
      }

      // Find hook target (or fall back to the group body)
      const target = groupElement.querySelector(`.ext-hook-target[data-ext-name="${ext.name}"]`)
        || groupElement.querySelector(".ext-group-body");

      // onRender
      if (hooks.onRender) {
        hooks.onRender(target, controlMap, ext);
      }

      // Wire onChange to all controls in this extension
      if (hooks.onChange) {
        for (const [relIdx, el] of Object.entries(controlMap)) {
          const handler = () => {
            hooks.onChange(parseInt(relIdx), el.type === "checkbox" ? el.checked : el.value, controlMap, target);
          };
          el.addEventListener("input", handler);
          el.addEventListener("change", handler);
        }
      }

      // Store hooks ref for potential future use (onCollect, etc.)
      ext._hooks = hooks;
      console.log(`[Studio Bridge] Hooks loaded for ${ext.blueprint?.title || ext.title}`);
    } catch (e) {
      console.warn(`[Studio Bridge] Hooks failed for ${ext.title}:`, e);
    }
  },

  /** Wire all dependencies — visibility, value propagation, choices updates. */
  _wireDependencies(extElement, ext) {
    if (!ext.dependencies?.length) return;

    for (const dep of ext.dependencies) {
      const triggerCtrl = ext.controls.find(c => c.index === dep.trigger);
      if (!triggerCtrl) continue;

      const applyEffects = () => {
        let val = null;

        if (triggerCtrl.type === "dropdown") {
          const sel = extElement.querySelector(`select[data-arg-index="${dep.trigger}"]`);
          if (sel) val = sel.value;
        } else if (triggerCtrl.type === "radio") {
          extElement.querySelectorAll(`input[name="ext_radio_${dep.trigger}"]`)
            .forEach(r => { if (r.checked) val = r.value; });
        } else if (triggerCtrl.type === "checkbox") {
          const cb = extElement.querySelector(`input[data-arg-index="${dep.trigger}"]`);
          if (cb) val = cb.checked ? "true" : "false";
        }

        if (val == null || !dep.effects[val]) return;
        const fx = dep.effects[val];

        // Group visibility
        if (fx.show_groups) {
          for (const gid of fx.show_groups) {
            const el = extElement.querySelector(`[data-group-id="${gid}"]`);
            if (el) el.style.display = "";
          }
        }
        if (fx.hide_groups) {
          for (const gid of fx.hide_groups) {
            const el = extElement.querySelector(`[data-group-id="${gid}"]`);
            if (el) el.style.display = "none";
          }
        }

        // Value propagation — set control values
        if (fx.set_values) {
          for (const [idx, newVal] of Object.entries(fx.set_values)) {
            const el = extElement.querySelector(`[data-arg-index="${idx}"]`);
            if (!el) continue;

            if (el.type === "checkbox") {
              el.checked = !!newVal;
            } else if (el.type === "range") {
              el.value = newVal;
              // Update the display span
              const span = el.nextElementSibling;
              if (span?.classList.contains("ext-slider-val")) {
                span.textContent = newVal;
              }
            } else if (el.type === "radio") {
              // For radio groups, find the matching one
              extElement.querySelectorAll(`input[name="${el.name}"]`)
                .forEach(r => { r.checked = (r.value === String(newVal)); });
            } else {
              el.value = newVal;
            }
          }
        }

        // Choices updates — swap dropdown options
        if (fx.set_choices) {
          for (const [idx, choices] of Object.entries(fx.set_choices)) {
            const sel = extElement.querySelector(`select[data-arg-index="${idx}"]`);
            if (!sel || !Array.isArray(choices)) continue;
            const currentVal = sel.value;
            sel.innerHTML = choices.map(ch =>
              `<option value="${ch}" ${ch === currentVal ? "selected" : ""}>${ch}</option>`
            ).join("");
          }
        }

        // Individual control visibility
        if (fx.set_visible) {
          for (const [idx, vis] of Object.entries(fx.set_visible)) {
            const el = extElement.querySelector(`[data-arg-index="${idx}"]`);
            if (!el) continue;
            const wrapper = el.closest(".ext-control");
            if (wrapper) wrapper.style.display = vis ? "" : "none";
          }
        }
      };

      // Bind to the trigger control
      if (triggerCtrl.type === "dropdown") {
        const sel = extElement.querySelector(`select[data-arg-index="${dep.trigger}"]`);
        if (sel) sel.addEventListener("change", applyEffects);
      } else if (triggerCtrl.type === "radio") {
        extElement.querySelectorAll(`input[name="ext_radio_${dep.trigger}"]`)
          .forEach(r => r.addEventListener("change", applyEffects));
      } else if (triggerCtrl.type === "checkbox") {
        const cb = extElement.querySelector(`input[data-arg-index="${dep.trigger}"]`);
        if (cb) cb.addEventListener("change", applyEffects);
      }
    }
  },

  collectArgs() {
    // Build set of arg indices belonging to disabled extensions
    const disabledIndices = new Set();
    for (const ext of this.manifest) {
      if (this._disabled.has(ext.name)) {
        for (let i = ext.args_from; i < ext.args_to; i++) disabledIndices.add(String(i));
      }
    }

    const args = {};
    document.querySelectorAll("[data-arg-index]").forEach(el => {
      const idx = el.dataset.argIndex;
      if (disabledIndices.has(idx)) return; // Skip disabled extensions
      if (el.type === "checkbox") {
        args[idx] = el.checked;
      } else if (el.type === "radio") {
        if (el.checked) args[idx] = el.value;
      } else if (el.type === "range" || el.type === "number") {
        const v = parseFloat(el.value);
        const step = parseFloat(el.step);
        args[idx] = (step && step % 1 === 0) ? parseInt(el.value) : v;
      } else {
        args[idx] = el.value;
      }
    });
    return Object.keys(args).length ? args : null;
  }
};


// ═══════════════════════════════════════════
// THEME SWITCHER
// ═══════════════════════════════════════════

// UI1. Themes moved to studio-themes.js (window.StudioThemes): the built-in
// list, the saved choice (now a Studio preference, not only localStorage)
// and custom themes. It themes the page as it loads; studio-themes-ui.js
// binds the Settings tiles. This keeps the old call site harmless.
const ThemeSwitcher = {
  init() {
    if (!window.StudioThemes) console.warn("[Themes] studio-themes.js did not load; the default theme stays.");
  },
};

// UI1. The pinned Generate bar repeats the Jobs block's status chip, so the
// state of the queue is readable next to Generate however far the panel is
// scrolled. A mirror, not a move: the chip stays the Jobs block's own, and
// studio-model-controls.js keeps writing only to it.
const GenStatusMirror = {
  init() {
    const out = document.getElementById("genStatusMirror");
    const chip = document.getElementById("studioStageChip");
    if (!out) return;
    if (!chip) { out.hidden = true; return; }
    const label = out.querySelector(".gen-status-text");
    const sync = () => {
      const status = chip.textContent.trim();
      out.hidden = !status || chip.hidden;
      out.dataset.stage = chip.dataset.stage || "idle";
      if (label) label.textContent = _i18n("ui.jobs.statusLine", "Jobs: {status}", { status });
    };
    sync();
    new MutationObserver(sync).observe(chip, {
      childList: true, characterData: true, subtree: true,
      attributes: true, attributeFilter: ["data-stage", "hidden"],
    });
    window.addEventListener("i18n:change", sync);
  },
};

// WS1. The docked options bar (owner, 2026-10-21: direction B). Two jobs:
// it names the active tool (its icon and its tooltip name, copied from the
// tool strip, so nothing is spelled twice), and it reports its own height as
// --options-dock-h on the canvas area, which places the document strip and
// the canvas viewport below it. The bar wraps to a second row when a tool's
// options do not fit, so the height is measured, not assumed.
const OptionsDock = {
  init() {
    const dock = document.getElementById("optionsDock");
    const area = document.getElementById("canvasArea");
    const strip = document.getElementById("toolstrip");
    if (!dock || !area) return;
    const label = dock.querySelector(".dock-tool-name");
    const icon = dock.querySelector(".dock-tool-icon");
    const syncTool = () => {
      const active = strip?.querySelector(".tool-btn.active");
      if (!active) return;
      const name = active.dataset.toolTip ? _toolTipName(active.dataset.toolTip) : (active.getAttribute("aria-label") || "");
      if (label) label.textContent = name;
      const svg = active.querySelector("svg");
      if (icon) icon.replaceChildren(...(svg ? [svg.cloneNode(true)] : []));
    };
    syncTool();
    if (strip) new MutationObserver(syncTool).observe(strip, { subtree: true, attributes: true, attributeFilter: ["class"] });
    window.addEventListener("i18n:change", syncTool);
    let last = -1;
    const syncHeight = () => {
      const h = Math.round(dock.getBoundingClientRect().height);
      if (h === last || h === 0) return;
      last = h;
      area.style.setProperty("--options-dock-h", h + "px");
      // The viewport changed size: the same path a window resize takes
      // refits the canvas.
      window.dispatchEvent(new Event("resize"));
    };
    syncHeight();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(syncHeight).observe(dock);
  },
};


// ═══════════════════════════════════════════
// LAYOUT PRESETS (WP-L1) + BLOCK/ZONE REGISTRY (WP-L3)
// ═══════════════════════════════════════════

// Block registry + marker-based re-mount mechanism. Each [data-block]
// element gets a hidden marker recording its factory DOM position so a
// factory restore is always exact. Nodes are MOVED (appendChild /
// insertBefore), never cloned — IDs, state, and listeners survive.
// Markers are only created when a layout first deviates from factory, so
// a session that never customizes gets zero DOM changes.
//
// Zones: "panel" (#page-generate) and "deck" (#deckZone). The session
// strip is its own grid column — registered for hide/restore only, never
// part of a zone and never drag-targetable (v1).
const LayoutBlocks = {
  _order: ["prompt", "lora", "negative", "generate"], // factory deck-zone blocks
  registry: new Map(), // id -> {id, el, label, canHide, home: "panel"|"ext"|"strip"}
  _factoryPanelIds: [],
  _lastStructured: false, // last applyMap restructured the DOM (custom/lift)

  _STATIC_BLOCKS: [
    { id: "prompt",     label: "Prompt",        canHide: false },
    { id: "lora",       label: "LoRAs",         canHide: true  },
    { id: "negative",   label: "Negative",      canHide: true  },
    { id: "generate",   label: "Generate",      canHide: false },
    { id: "output",     label: "Output gallery", canHide: true },
    { id: "layers",     label: "Layers",        canHide: true  },
    { id: "history",    label: "History",       canHide: true  },
    { id: "regions",    label: "Regions",       canHide: true  },
    { id: "model",      label: "Model & VAE",   canHide: true  },
    { id: "refiner",    label: "Refiner",       canHide: true  },
    { id: "sampling",   label: "Sampling",      canHide: true  },
    { id: "frame",      label: "Canvas",        canHide: true  },
    { id: "seedbatch",  label: "Seed",           canHide: true  },
    { id: "hires",      label: "Hires Fix",     canHide: true  },
    { id: "adetailer",  label: "ADetailer",     canHide: true  },
    { id: "upscale",    label: "Upscale",       canHide: true  },
    { id: "controlnet", label: "ControlNet",    canHide: true  },
  ],

  registerStatic() {
    if (this._factoryPanelIds.length) return; // once
    const byId = Object.fromEntries(this._STATIC_BLOCKS.map(b => [b.id, b]));
    // Factory panel order = document order at boot (factory DOM).
    document.querySelectorAll('#page-generate [data-block]').forEach(el => {
      const def = byId[el.dataset.block];
      if (!def) return;
      this.register(def.id, el, { label: def.label, canHide: def.canHide, home: "panel" });
      this._factoryPanelIds.push(def.id);
    });
    const strip = document.getElementById("sessionStrip");
    if (strip) this.register("strip", strip, { label: "Session strip", canHide: true, home: "strip" });
  },

  // Dynamic registration (extension-injected panels). Re-registration with
  // a new element replaces the old one — the stale node is removed so a
  // re-rendered extension can't end up duplicated in a zone.
  register(id, el, opts = {}) {
    const prev = this.registry.get(id);
    if (prev && prev.el !== el && prev.el?.isConnected) prev.el.remove();
    el.dataset.block = id;
    el.dataset.blockLabel = opts.label || id;
    this.registry.set(id, {
      id, el,
      label: opts.label || id,
      canHide: opts.canHide !== false,
      home: opts.home || "panel",
    });
  },

  _ensureMarkers() {
    for (const { el, id } of this.registry.values()) {
      if (id === "strip") continue; // never re-mounted
      if (!el.isConnected) continue;
      const m = document.querySelector(`.layout-home[data-home-for="${id}"]`);
      if (m) continue;
      const marker = document.createElement("span");
      marker.className = "layout-home";
      marker.dataset.homeFor = id;
      marker.hidden = true;
      el.parentElement.insertBefore(marker, el);
    }
  },

  _restoreAll() {
    for (const { el, id } of this.registry.values()) {
      if (id === "strip") continue;
      const marker = document.querySelector(`.layout-home[data-home-for="${id}"]`);
      if (!el || !marker) continue;
      if (el.previousElementSibling !== marker) {
        marker.parentElement.insertBefore(el, marker.nextSibling);
      }
    }
  },

  factoryMap(base) {
    base = base === "deck" ? "deck" : "classic";
    const panel = [...this._factoryPanelIds];
    const zones = base === "deck"
      ? { panel: panel.filter(id => !this._order.includes(id)), deck: [...this._order] }
      : { panel, deck: [] };
    return {
      schema: 1, module: "canvas", name: "", base,
      panelWidth: 0, // 0 = unmanaged (leave the panel width alone)
      zones, hidden: [],
      strip: { collapsed: SessionStrip.isCollapsed(), visible: true },
    };
  },

  // Structural comparison only — strip state and panel width don't make a
  // layout "custom" (they apply without restructuring the DOM).
  isFactory(map) {
    const fac = this.factoryMap(map.base);
    const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    return eq(map.zones.panel, fac.zones.panel)
        && eq(map.zones.deck, fac.zones.deck)
        && map.hidden.length === 0;
  },

  // Merge rules (schema resilience), applied on every load:
  //  - unknown block ids dropped silently
  //  - registered blocks missing from the map appended to their factory
  //    zone in factory order (ext-home blocks just stay at their marker)
  //  - unknown top-level keys preserved for round-trip
  //  - schema mismatch -> factory fallback for `base` + toast (the file
  //    itself is never touched)
  normalizeMap(raw) {
    const base = raw?.base === "deck" ? "deck" : "classic";
    const fac = this.factoryMap(base);
    if (!raw || typeof raw !== "object") return fac;
    if (raw.schema !== undefined && raw.schema !== 1) {
      showToast(_i18n("toast.layout.schema", "Layout file uses an unsupported schema — using the factory layout"), "info");
      return fac;
    }
    const known = id => {
      const r = this.registry.get(id);
      return !!r && r.home !== "strip";
    };
    const out = { ...raw, schema: 1, module: "canvas", base };
    const seen = new Set();
    const clean = list => (Array.isArray(list) ? list : [])
      .filter(id => typeof id === "string" && known(id) && !seen.has(id) && (seen.add(id), true));
    const zones = raw.zones || {};
    out.zones = { panel: clean(zones.panel), deck: clean(zones.deck) };
    out.hidden = (Array.isArray(raw.hidden) ? raw.hidden : [])
      .filter(id => typeof id === "string" && known(id)
        && this.registry.get(id).canHide && !seen.has(id) && (seen.add(id), true));
    for (const id of fac.zones.panel) if (!seen.has(id)) { out.zones.panel.push(id); seen.add(id); }
    for (const id of fac.zones.deck) if (!seen.has(id)) { out.zones.deck.push(id); seen.add(id); }
    let pw = Number.isInteger(raw.panelWidth) ? raw.panelWidth : 0;
    if (pw !== 0) pw = Math.max(420, Math.min(900, pw));
    out.panelWidth = pw;
    out.strip = {
      collapsed: !!raw.strip?.collapsed,
      visible: raw.strip?.visible !== false,
    };
    out.name = typeof raw.name === "string" ? raw.name : "";
    return out;
  },

  // Apply a layout map. Idempotent: factory restore first, then the
  // custom structure (if any). opts.lift forces the explicit zone-child
  // structure even for factory-equivalent maps — Customize mode uses it
  // so dragging and DOM-order sync are uniform.
  applyMap(map, opts = {}) {
    map = this.normalizeMap(map);
    const structured = !this.isFactory(map) || !!opts.lift;
    if (structured || this._lastStructured || map.base === "deck") this._ensureMarkers();
    this._restoreAll();
    const panel = document.querySelector('[data-zone="panel"]');
    const deck = document.getElementById("deckZone");
    if (structured) {
      // Lift the panel blocks to direct zone children, in map order, above
      // the remaining (non-block) panel content.
      const anchor = panel ? panel.firstElementChild : null;
      for (const id of map.zones.panel) {
        const r = this.registry.get(id);
        if (r?.el && panel) panel.insertBefore(r.el, anchor);
      }
      for (const id of map.zones.deck) {
        const r = this.registry.get(id);
        if (r?.el && deck) deck.appendChild(r.el);
      }
      for (const id of map.hidden) this.registry.get(id)?.el?.remove();
      document.documentElement.setAttribute("data-layout-custom", "");
    } else {
      if (map.base === "deck" && deck) {
        for (const id of map.zones.deck) {
          const r = this.registry.get(id);
          if (r?.el && r.el.parentElement !== deck) deck.appendChild(r.el);
        }
      }
      document.documentElement.removeAttribute("data-layout-custom");
    }
    this._lastStructured = structured;
    SessionStrip.applyState(map.strip);
    const panelRight = document.getElementById("panelRight");
    if (panelRight && map.panelWidth >= 420) {
      panelRight.style.width = map.panelWidth + "px";
      document.documentElement.style.setProperty("--studio-panel-width", map.panelWidth + "px");
    }
    // Trip the same path a window resize takes so canvas zoom/fit math
    // recomputes for the new canvas-area size.
    window.dispatchEvent(new Event("resize"));
  },

  // Back-compat wrappers (WP-L1 API)
  mountDeck() { this.applyMap(this.factoryMap("deck")); },
  mountClassic() { this.applyMap(this.factoryMap("classic")); },
};

// Vertical rail between canvas and params panel mirroring the output
// gallery. Pure view over the existing State.output* arrays — WP-L2
// replaces the data layer underneath without touching this.
const SessionStrip = {
  render() {
    // The strip column is active under the deck preset or Classic with
    // the "Session strip in Classic" setting — both set data-strip-col.
    const scroll = document.getElementById("sessionStripScroll");
    if (!scroll) return;
    if (!document.documentElement.hasAttribute("data-strip-col")) {
      scroll.replaceChildren();
      return;
    }
    _renderSessionThumbs(scroll, true);
    const count = document.getElementById("sessionStripCount");
    if (count) count.textContent = State.sessionEntries.length ? String(State.sessionEntries.length) : "";
  },

  isCollapsed() {
    const strip = document.getElementById("sessionStrip");
    if (strip) return strip.classList.contains("collapsed");
    return localStorage.getItem("studio-strip-collapsed") === "true";
  },

  // "Session strip in Classic" — user opt-in; the strip column itself is
  // gated by the data-strip-col root attribute in CSS.
  classicEnabled() {
    return localStorage.getItem("studio-classic-strip") === "true";
  },

  syncStripCol() {
    const on = LayoutSwitcher.current === "deck" || this.classicEnabled();
    document.documentElement.toggleAttribute("data-strip-col", on);
    this.syncLive();
  },

  // data-strip-live = the strip is actually on screen (column active AND
  // not hidden via the layout map). While live, the panel's duplicate
  // thumbnail grid is hidden (CSS) — info + action buttons remain.
  syncLive() {
    const strip = document.getElementById("sessionStrip");
    const live = document.documentElement.hasAttribute("data-strip-col")
      && !!strip && !strip.classList.contains("strip-hidden");
    document.documentElement.toggleAttribute("data-strip-live", live);
  },

  initClassicToggle() {
    const t = document.getElementById("toggleClassicStrip");
    if (!t) return;
    t.classList.toggle("on", this.classicEnabled());
    t.addEventListener("click", () => {
      // localStorage is the source of truth — invert it and FORCE the
      // knob class to match. Robust regardless of whether the global
      // .toggle-track handler fired before, after, or not at all.
      const on = !this.classicEnabled();
      localStorage.setItem("studio-classic-strip", String(on));
      t.classList.toggle("on", on);
      this.syncStripCol();
      this.render();
      window.dispatchEvent(new Event("resize"));
    });
  },

  // Strip state lives in the layout map (WP-L3). Visible:false collapses
  // the grid column entirely; the hidden tray offers restore.
  applyState(strip) {
    const el = document.getElementById("sessionStrip");
    if (!el || !strip) return;
    el.classList.toggle("collapsed", !!strip.collapsed);
    el.classList.toggle("strip-hidden", strip.visible === false);
    this.syncLive();
  },

  initCollapse() {
    const strip = document.getElementById("sessionStrip");
    const toggle = document.getElementById("sessionStripToggle");
    if (!strip || !toggle) return;
    // WP-L1 fallback key — read once for migration; the layout map owns
    // the state from here on (no further writes to the old key).
    if (localStorage.getItem("studio-strip-collapsed") === "true") {
      strip.classList.add("collapsed");
    }
    toggle.addEventListener("click", () => {
      const collapsed = strip.classList.toggle("collapsed");
      LayoutManager.setStripState({ collapsed });
      // Canvas-area width changed — recompute zoom/fit
      window.dispatchEvent(new Event("resize"));
    });
    // Collapsed rail: clicking anywhere on it expands (the slim rail's
    // dedicated button is easy to miss). Buttons keep their own handlers;
    // the toggle's click above already flips the class before this runs.
    strip.addEventListener("click", e => {
      if (!strip.classList.contains("collapsed")) return;
      if (e.target.closest("button")) return;
      strip.classList.remove("collapsed");
      LayoutManager.setStripState({ collapsed: false });
      window.dispatchEvent(new Event("resize"));
    });
  },
};

const LayoutSwitcher = {
  current: "classic",

  init() {
    LayoutManager.init();
    SessionStrip.initCollapse();
    SessionStrip.initClassicToggle();
    Customizer.init();
    const saved = window.Prefs?.get("layout_preset", "classic") || "classic";
    this.apply(saved, /*boot*/ true);
    // Local layout cache wiped but a named layout was active: restore it
    // from the server file (best-effort, async).
    if (!LayoutManager.working && LayoutManager.activeName) {
      LayoutManager.loadByName(LayoutManager.activeName, { silent: true });
    }

    document.getElementById("layoutSelector")?.addEventListener("click", async e => {
      const btn = e.target.closest(".layout-btn");
      if (!btn) return;
      const preset = btn.dataset.layoutPreset === "deck" ? "deck" : "classic";
      // Only an UNSAVED custom layout needs a heads-up (a single confirm,
      // never a forced save). Named layouts live on the server and stay
      // loadable, so switching away from one is silent.
      if (LayoutManager.isCustomActive() && !LayoutManager.activeName) {
        if (!(await studioConfirm(_i18n("layout.confirm.replaceUnsaved",
            "Replace your current custom layout? It isn't saved — Cancel and use Save as… first to keep it."),
            { confirm: _i18n("dialog.replace", "Replace"), danger: true }))) {
          return;
        }
      }
      if (Customizer.active) Customizer.exit({ skipSave: true });
      LayoutManager.activeName = "";
      this.apply(preset);
    });
  },

  // Set the base preset attribute/state without applying a map (used by
  // layout-file loads, whose map is applied separately).
  setBase(base) {
    base = base === "deck" ? "deck" : "classic";
    if (base === "deck") document.documentElement.setAttribute("data-layout", "deck");
    else document.documentElement.removeAttribute("data-layout");
    this.current = base;
    window.Prefs?.set("layout_preset", base);
    this._updateButtons(base);
    SessionStrip.syncStripCol();
  },

  apply(preset, boot = false) {
    preset = preset === "deck" ? "deck" : "classic";
    const cached = boot ? LayoutManager.loadCached() : null;
    if (boot && cached && !LayoutBlocks.isFactory(cached)) {
      // Custom layout boot — restore the saved structure.
      this.setBase(cached.base);
      LayoutManager.setWorking(cached, LayoutManager.activeName);
      LayoutBlocks.applyMap(cached);
      SessionStrip.render();
      if (cached.base === "deck") this._discloseSections();
      return;
    }
    if (boot && preset === "classic") {
      // Classic at boot is the factory DOM — touch nothing structural
      // (no markers, no storage write, no resize dispatch) so a session
      // that never customizes stays byte-identical to pre-WP behavior.
      // (Classic + "Session strip in Classic" is an explicit opt-in.)
      this.current = "classic";
      this._updateButtons("classic");
      SessionStrip.syncStripCol();
      if (SessionStrip.classicEnabled()) SessionStrip.render();
      if (cached) {
        // Factory-equivalent map may still carry strip state / width.
        LayoutManager.setWorking(cached, LayoutManager.activeName);
        SessionStrip.applyState(cached.strip);
        const panelRight = document.getElementById("panelRight");
        if (panelRight && cached.panelWidth >= 420) {
          panelRight.style.width = cached.panelWidth + "px";
        }
      }
      return;
    }
    this.setBase(preset);
    const map = (boot && cached && cached.base === preset)
      ? cached
      : LayoutBlocks.factoryMap(preset);
    LayoutManager.setWorking(map, boot ? LayoutManager.activeName : "");
    LayoutBlocks.applyMap(map); // dispatches the resize event itself
    SessionStrip.render();
    if (preset === "deck") this._discloseSections();
  },

  // Disclose all feature sections on entering deck. Sets the accordion's
  // own steady open state (open class + max-height:none + arrow class —
  // exactly what _toggleCollapseBody reaches after its transition) instead
  // of header.click(): the click path measures scrollHeight, which is 0
  // while the Generate page is hidden (e.g. switching presets from the
  // Settings tab) and would latch sections shut. Users can still collapse
  // them afterwards.
  _discloseSections() {
    document.querySelectorAll("#page-generate .collapse-section").forEach(sec => {
      const header = sec.querySelector(".collapse-header");
      const body = sec.querySelector(".collapse-body");
      if (!header || !body || body.classList.contains("open")) return;
      body.classList.add("open");
      body.style.maxHeight = "none";
      header.querySelector(".collapse-arrow")?.classList.add("open");
    });
    document.querySelectorAll("#page-extensions .ext-group:not(.open)").forEach(g => {
      g.classList.add("open");
    });
  },

  _updateButtons(active) {
    document.querySelectorAll("#layoutSelector .layout-btn").forEach(btn => {
      btn.classList.toggle("active", (btn.dataset.layoutPreset || "classic") === active);
    });
  },
};


// ═══════════════════════════════════════════
// LAYOUT MANAGER (WP-L3) — working map + layout files
// ═══════════════════════════════════════════

const LayoutManager = {
  working: null,     // the active (normalized) layout map
  activeName: "",    // slug of the loaded named layout, "" when unsaved
  _ready: false,

  init() {
    LayoutBlocks.registerStatic();
    this.activeName = localStorage.getItem("studio-layout-name") || "";
    this._bindUI();
    this._updateNameDisplay();
    this.refreshList();
    this._ready = true;
  },

  loadCached() {
    try {
      const raw = localStorage.getItem("studio-layout-map");
      return raw ? LayoutBlocks.normalizeMap(JSON.parse(raw)) : null;
    } catch (_) { return null; }
  },

  setWorking(map, name = "") {
    this.working = LayoutBlocks.normalizeMap(map);
    this.activeName = name || "";
    this.persistLocal();
    this._updateNameDisplay();
  },

  ensureWorking() {
    if (!this.working) this.working = LayoutBlocks.factoryMap(LayoutSwitcher.current);
    return this.working;
  },

  isCustomActive() {
    return !!this.working && !LayoutBlocks.isFactory(this.working);
  },

  persistLocal() {
    try {
      if (this.working) localStorage.setItem("studio-layout-map", JSON.stringify(this.working));
      localStorage.setItem("studio-layout-name", this.activeName);
    } catch (_) {}
  },

  reapply(opts) {
    if (this._ready && this.working) LayoutBlocks.applyMap(this.working, opts);
  },

  setStripState(patch) {
    Object.assign(this.ensureWorking().strip, patch);
    this.persistLocal();
  },

  setPanelWidth(w) {
    this.ensureWorking().panelWidth = w;
    this.persistLocal();
  },

  // Read zone order back from the DOM. Only meaningful while Customize
  // mode has the blocks lifted to direct zone children.
  syncFromDOM() {
    const map = this.ensureWorking();
    const ids = zone => zone
      ? [...zone.querySelectorAll(":scope > [data-block]")]
          .map(b => b.dataset.block)
          .filter(id => !map.hidden.includes(id))
      : [];
    map.zones.panel = ids(document.querySelector('[data-zone="panel"]'));
    map.zones.deck = ids(document.getElementById("deckZone"));
    this.persistLocal();
  },

  slugify(name) {
    return String(name || "").toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
  },

  _updateNameDisplay() {
    const el = document.getElementById("layoutCurrentName");
    if (el) el.textContent = this.activeName || "—";
  },

  async refreshList() {
    try {
      const r = await fetch(API.base + "/studio/layouts");
      if (!r.ok) return;
      const data = await r.json();
      const sel = document.getElementById("layoutLoadSelect");
      if (!sel) return;
      const ph = sel.querySelector('option[value=""]')?.outerHTML
        || '<option value="">Load layout…</option>';
      sel.innerHTML = ph + (data.layouts || []).map(l =>
        `<option value="${l.name}">${l.name} (${l.base})</option>`).join("");
      sel.value = "";
    } catch (_) { /* best-effort; the list refreshes on next save/load */ }
  },

  async save(opts = {}) {
    if (!this.activeName) return this.saveAs(opts);
    return this._post(this.activeName, opts);
  },

  async saveAs(opts = {}) {
    const name = window.prompt(_i18n("layout.prompt.name", "Layout name:"), this.activeName || "my-layout");
    if (name == null) return false; // cancelled
    const slug = this.slugify(name);
    if (!slug) {
      showToast(_i18n("toast.layout.badName", "Invalid layout name"), "error");
      return false;
    }
    return this._post(slug, opts);
  },

  async _post(slug, opts = {}) {
    const map = { ...this.ensureWorking(), name: slug };
    try {
      const r = await fetch(API.base + "/studio/layouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: slug, map }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) {
        if (!opts.silent) showToast(data.error || _i18n("toast.layout.saveFailed", "Layout save failed"), "error");
        return false;
      }
      this.activeName = slug;
      this.working.name = slug;
      this.persistLocal();
      this._updateNameDisplay();
      this.refreshList();
      if (!opts.silent) showToast(_i18n("toast.layout.saved", "Layout saved"), "success");
      return true;
    } catch (e) {
      if (!opts.silent) showToast("Layout save failed: " + e.message, "error");
      return false;
    }
  },

  // Exit-customize hook: always cache locally; update the named file
  // silently when one is loaded.
  saveOnExit() {
    this.persistLocal();
    if (this.activeName) this._post(this.activeName, { silent: true });
  },

  // One-click escape hatch back to the factory layout for the current
  // base preset. Never touches layout files on disk.
  resetToFactory() {
    if (Customizer.active) Customizer.exit({ skipSave: true });
    const base = LayoutSwitcher.current;
    this.setWorking(LayoutBlocks.factoryMap(base), "");
    LayoutBlocks.applyMap(this.working);
    SessionStrip.render();
    if (base === "deck") LayoutSwitcher._discloseSections();
    Customizer._renderTray();
    showToast(_i18n("toast.layout.reset", "Layout reset to default"), "success");
  },

  async loadByName(name, opts = {}) {
    const slug = this.slugify(name);
    if (!slug) return false;
    try {
      const r = await fetch(API.base + "/studio/layouts/" + encodeURIComponent(slug));
      if (!r.ok) {
        if (!opts.silent) showToast(_i18n("toast.layout.notFound", "Layout not found"), "error");
        return false;
      }
      const raw = await r.json();
      this.applyLoaded(raw, slug);
      if (!opts.silent) showToast(_i18n("toast.layout.loaded", "Layout loaded"), "success");
      return true;
    } catch (e) {
      if (!opts.silent) showToast("Layout load failed: " + e.message, "error");
      return false;
    }
  },

  applyLoaded(raw, name) {
    const map = LayoutBlocks.normalizeMap(raw); // merge rules / schema fallback
    LayoutSwitcher.setBase(map.base);
    this.setWorking(map, name);
    LayoutBlocks.applyMap(map, { lift: Customizer.active });
    SessionStrip.render();
    if (map.base === "deck") LayoutSwitcher._discloseSections();
    if (Customizer.active) Customizer.refreshChrome();
    else Customizer._renderTray();
  },

  async deleteActive() {
    const slug = this.activeName;
    if (!slug) {
      showToast(_i18n("toast.layout.noneActive", "No named layout is active"), "info");
      return;
    }
    if (!(await studioConfirm(_i18n("layout.confirm.delete", "Delete this layout file?"),
      { confirm: _i18n("dialog.delete", "Delete"), danger: true }))) return;
    try {
      const r = await fetch(API.base + "/studio/layouts/" + encodeURIComponent(slug), { method: "DELETE" });
      if (!r.ok) {
        showToast(_i18n("toast.layout.deleteFailed", "Layout delete failed"), "error");
        return;
      }
      this.activeName = "";
      this.persistLocal();
      this._updateNameDisplay();
      this.refreshList();
      showToast(_i18n("toast.layout.deleted", "Layout deleted"), "success");
    } catch (e) {
      showToast("Layout delete failed: " + e.message, "error");
    }
  },

  _bindUI() {
    document.getElementById("layoutSaveBtn")?.addEventListener("click", () => {
      if (Customizer.active) this.syncFromDOM();
      this.save();
    });
    document.getElementById("layoutSaveAsBtn")?.addEventListener("click", () => {
      if (Customizer.active) this.syncFromDOM();
      this.saveAs();
    });
    document.getElementById("layoutDeleteBtn")?.addEventListener("click", () => this.deleteActive());
    document.getElementById("layoutResetBtn")?.addEventListener("click", () => this.resetToFactory());
    document.getElementById("layoutLoadSelect")?.addEventListener("change", e => {
      const name = e.target.value;
      e.target.value = "";
      if (name) this.loadByName(name);
    });
  },
};


// ═══════════════════════════════════════════
// CUSTOMIZE MODE (WP-L3)
// ═══════════════════════════════════════════
// Explicit edit mode: registered blocks become draggable between zones,
// hideable (tray restores), and the params panel is resizable. ALL chrome
// is gated on body.customizing — a user who never customizes sees none
// of it. The canvas/viewport are never blocks and never move.

const Customizer = {
  active: false,
  _drag: null,
  _ghost: null,
  _indicator: null,

  init() {
    document.getElementById("toggleCustomize")?.addEventListener("click", () => this.toggle());
    document.getElementById("sessionStripHide")?.addEventListener("click", () => this.hideStrip());
    document.getElementById("hiddenTrayChips")?.addEventListener("click", e => {
      const chip = e.target.closest("[data-restore]");
      if (chip) this.restoreBlock(chip.dataset.restore);
    });
    document.addEventListener("click", e => {
      const btn = e.target.closest(".blk-hide");
      if (btn && this.active) this.hideBlock(btn.dataset.blockHide);
    });
    this._bindDrag();
    this._bindDivider();
    window.addEventListener("resize", () => this.updateToggleState());
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && this._drag) this._cancelDrag();
    });
    this.updateToggleState();
    this._renderTray();
  },

  // Generation lock + viewport gate. Checked at entry AND reflected on
  // the Settings toggle (disabled look + tooltip).
  blocked() {
    if (State.generating) return _i18n("layout.customize.blocked.generating", "Not available while generating");
    if (typeof Live !== "undefined" && Live.active) return _i18n("layout.customize.blocked.live", "Not available during Live Painting");
    if (window.innerWidth < 1600) return _i18n("layout.customize.blocked.narrow", "Needs a window at least 1600px wide");
    return "";
  },

  updateToggleState() {
    const t = document.getElementById("toggleCustomize");
    if (!t) return;
    const reason = this.active ? "" : this.blocked();
    t.classList.toggle("disabled", !!reason);
    t.title = reason;
    t.classList.toggle("on", this.active);
  },

  toggle() {
    if (this.active) this.exit();
    else this.enter();
  },

  enter() {
    const reason = this.blocked();
    if (reason) {
      showToast(reason, "info");
      // The global .toggle-track handler flipped the knob before us —
      // force it back to the real (inactive) state.
      this.updateToggleState();
      return;
    }
    if (this.active) return;
    LayoutManager.ensureWorking();
    this.active = true;
    document.body.classList.add("customizing");
    // Normalize: lift the panel blocks to explicit zone children so drag
    // targets and DOM-order sync are uniform. Exit re-applies without the
    // lift, restoring factory nesting when the map is factory-equivalent.
    LayoutManager.reapply({ lift: true });
    this.refreshChrome();
    this.updateToggleState();
  },

  exit(opts = {}) {
    if (!this.active) return;
    this.active = false;
    this._cancelDrag();
    document.body.classList.remove("customizing");
    this._removeHideButtons();
    LayoutManager.syncFromDOM();
    LayoutManager.reapply();
    this._renderTray();
    this.updateToggleState();
    if (!opts.skipSave) LayoutManager.saveOnExit();
  },

  refreshChrome() {
    this._removeHideButtons();
    this._injectHideButtons();
    this._renderTray();
  },

  _injectHideButtons() {
    if (!this.active) return;
    for (const r of LayoutBlocks.registry.values()) {
      // canHide:false blocks (prompt, generate) get no hide control; the
      // strip has its own × in its header.
      if (!r.canHide || r.id === "strip" || !r.el.isConnected) continue;
      if (r.el.querySelector(":scope > .blk-hide")) continue;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "blk-hide";
      b.dataset.blockHide = r.id;
      b.title = _i18n("layout.hide.tooltip", "Hide block");
      b.textContent = "✕";
      r.el.appendChild(b);
    }
  },

  _removeHideButtons() {
    document.querySelectorAll(".blk-hide").forEach(b => b.remove());
  },

  hideBlock(id) {
    const r = LayoutBlocks.registry.get(id);
    const map = LayoutManager.ensureWorking();
    if (!r || !r.canHide || map.hidden.includes(id)) return;
    map.hidden.push(id);
    r.el.remove(); // detached — the registry keeps the element alive
    LayoutManager.syncFromDOM();
    this._renderTray();
  },

  hideStrip() {
    if (!this.active) return;
    LayoutManager.setStripState({ visible: false });
    SessionStrip.applyState(LayoutManager.working.strip);
    this._renderTray();
    window.dispatchEvent(new Event("resize"));
  },

  restoreBlock(id) {
    const map = LayoutManager.ensureWorking();
    if (id === "strip") {
      LayoutManager.setStripState({ visible: true });
      SessionStrip.applyState(map.strip);
      this._renderTray();
      window.dispatchEvent(new Event("resize"));
      return;
    }
    const r = LayoutBlocks.registry.get(id);
    if (!r) return;
    map.hidden = map.hidden.filter(h => h !== id);
    if (this.active) {
      // Blocks are lifted — re-append to the end of the panel zone, above
      // the pinned tray, and read the order back from the DOM.
      const panel = document.querySelector('[data-zone="panel"]');
      const tray = document.getElementById("hiddenTray");
      if (panel) {
        panel.insertBefore(r.el, (tray && tray.parentElement === panel) ? tray : null);
      }
      LayoutManager.syncFromDOM();
      this._injectHideButtons();
    } else {
      // Tray used outside Customize mode (it stays visible while blocks
      // are hidden). The DOM isn't lifted here, so syncFromDOM would
      // corrupt the zone lists — append to the map instead and re-apply.
      if (!map.zones.panel.includes(id) && !map.zones.deck.includes(id)) {
        map.zones.panel.push(id);
      }
      LayoutManager.persistLocal();
      LayoutManager.reapply();
    }
    this._renderTray();
    window.dispatchEvent(new Event("resize"));
  },

  _renderTray() {
    const tray = document.getElementById("hiddenTray");
    const chips = document.getElementById("hiddenTrayChips");
    if (!tray || !chips) return;
    const map = LayoutManager.working;
    const items = [];
    if (map) {
      for (const id of map.hidden) {
        items.push({ id, label: LayoutBlocks.registry.get(id)?.label || id });
      }
      if (map.strip.visible === false) {
        items.push({ id: "strip", label: LayoutBlocks.registry.get("strip")?.label || "Session strip" });
      }
    }
    chips.innerHTML = items.map(it =>
      `<button type="button" class="hidden-chip" data-restore="${it.id}">${it.label}</button>`
    ).join("");
    tray.classList.toggle("has-items", items.length > 0);
  },

  // ── Drag & drop (pointer events) ──
  _bindDrag() {
    document.addEventListener("pointerdown", e => {
      if (!this.active || e.button !== 0) return;
      if (e.target.closest(".blk-hide") || e.target.closest(".customize-divider")) return;
      const blk = e.target.closest("[data-block]");
      // The strip is a grid column, not a zone child — not draggable (v1).
      if (!blk || blk.dataset.block === "strip") return;
      e.preventDefault();
      this._drag = { el: blk, id: blk.dataset.block, started: false, x: e.clientX, y: e.clientY };
    });

    document.addEventListener("pointermove", e => {
      const d = this._drag;
      if (!d) return;
      if (!d.started) {
        // 5px threshold so a stray click doesn't ghost
        if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 5) return;
        d.started = true;
        d.el.classList.add("dragging");
        this._ghost = document.createElement("div");
        this._ghost.className = "drag-ghost";
        this._ghost.textContent = LayoutBlocks.registry.get(d.id)?.label || d.id;
        document.body.appendChild(this._ghost);
        if (!this._indicator) {
          this._indicator = document.createElement("div");
          this._indicator.className = "drop-indicator";
        }
      }
      this._ghost.style.left = (e.clientX + 12) + "px";
      this._ghost.style.top = (e.clientY + 12) + "px";
      // Hit-test beneath the dragged block (spec mechanism: hide → probe →
      // restore; the ghost and indicator are pointer-events:none).
      const prevDisplay = d.el.style.display;
      d.el.style.display = "none";
      const under = document.elementFromPoint(e.clientX, e.clientY);
      d.el.style.display = prevDisplay;
      const zone = under?.closest?.("[data-zone]");
      // Deck zone is only a drop target while the deck preset is active —
      // under Classic it isn't rendered (v1 scope).
      if (!zone || (zone.dataset.zone === "deck" && LayoutSwitcher.current !== "deck")) {
        this._indicator.remove();
        return;
      }
      // Forgiving targeting: anywhere inside a zone snaps to the NEAREST
      // block (by center distance), before/after by its midpoint on the
      // zone's flow axis. The pointer never has to sit exactly on a block.
      const horizontal = zone.dataset.zone === "deck";
      let best = null, bestDist = Infinity;
      for (const b of zone.querySelectorAll(":scope > [data-block]")) {
        if (b === d.el) continue;
        const r = b.getBoundingClientRect();
        if (!r.width && !r.height) continue; // display:none block (e.g. Regions)
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) { bestDist = dist; best = b; }
      }
      if (best) {
        const r = best.getBoundingClientRect();
        const before = horizontal
          ? e.clientX < r.left + r.width / 2   // horizontal midpoint in deck
          : e.clientY < r.top + r.height / 2;  // vertical midpoint in panel
        zone.insertBefore(this._indicator, before ? best : best.nextSibling);
      } else {
        // Empty zone → indicator at zone end (panel keeps the hidden tray
        // pinned last).
        const tail = zone.dataset.zone === "panel" ? document.getElementById("hiddenTray") : null;
        zone.insertBefore(this._indicator, (tail && tail.parentElement === zone) ? tail : null);
      }
    });

    document.addEventListener("pointerup", () => {
      const d = this._drag;
      if (!d) return;
      if (d.started && this._indicator?.isConnected) {
        this._indicator.parentElement.insertBefore(d.el, this._indicator);
        LayoutManager.syncFromDOM();
      }
      this._cancelDrag();
    });
  },

  _cancelDrag() {
    if (this._drag?.el) this._drag.el.classList.remove("dragging");
    this._ghost?.remove();
    this._ghost = null;
    this._indicator?.remove();
    this._drag = null;
  },

  // ── Panel resize hit-strip (clamped 420–900) ──
  _bindDivider() {
    const div = document.getElementById("customizeDivider");
    const panel = document.getElementById("panelRight");
    if (!div || !panel) return;
    div.addEventListener("pointerdown", e => {
      if (!this.active || e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startW = panel.getBoundingClientRect().width;
      const move = ev => {
        const w = Math.max(420, Math.min(900, Math.round(startW + (startX - ev.clientX))));
        panel.style.width = w + "px";
        document.documentElement.style.setProperty("--studio-panel-width", w + "px");
      };
      const up = () => {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        LayoutManager.setPanelWidth(Math.round(panel.getBoundingClientRect().width));
        window.dispatchEvent(new Event("resize"));
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
    });
  },
};


// v6.10: Refine and AD are now truly independent — AD can run standalone
// on the ESRGAN output without a base img2img pass. Keep the function as
// a no-op so existing callers don't break, and leave the row always live.
function _syncUpscaleADState() {
  const row = document.getElementById("upscaleADRow");
  if (row) row.classList.remove("disabled");
}


// ═══════════════════════════════════════════
// VRAM MONITORING
// ═══════════════════════════════════════════

async function _refreshVRAM() {
  try {
    const v = await API.vram();
    if (v.available) {
      StatusBar.setVRAM(v.allocated_gb, v.reserved_gb, v.total_gb);
      console.log(`[Studio VRAM] ${v.allocated_gb} GB allocated / ${v.reserved_gb} GB reserved / ${v.total_gb} GB total` +
        (v.vram_reserve_gb > 0 ? ` (${v.vram_reserve_gb} GB set aside for compute)` : "") +
        (v.gpu_name ? ` (${v.gpu_name})` : ""));
    }
  } catch (_) {}
}


// ═══════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════

// ── Param scrub: hold & drag on number inputs to change values ──
// Attaches to every numeric .param-val input. Per-field ranges come from
// data-min/data-max/data-step (bare min/max/step attributes are honored as
// a fallback — the Soft Inpainting fields carry those); a field with no
// step infers one from its value's precision, and a field missing either
// bound scrubs with fixed per-pixel stepping instead of range mapping, so
// unbounded fields like seeds still work.
function _paramScrubDef(el) {
  const attr = (n) => el.dataset[n] ?? el.getAttribute(n);
  const min = parseFloat(attr("min"));
  const max = parseFloat(attr("max"));
  let step = parseFloat(attr("step"));
  if (!Number.isFinite(step)) step = String(el.value).includes(".") ? 0.01 : 1;
  return {
    min: Number.isFinite(min) ? min : -Infinity,
    max: Number.isFinite(max) ? max : Infinity,
    step,
  };
}
function _paramScrubFmt(v, step) {
  if (step >= 1) return String(v);
  // Round to the step's precision to avoid floating point noise
  return v.toFixed(String(step).split(".")[1]?.length || 2);
}
function _paramScrubApply(el, v, def) {
  v = Math.max(def.min, Math.min(def.max, v));
  if (def.step < 1) v = Math.round(v / def.step) * def.step;
  el.value = _paramScrubFmt(v, def.step);
}
function _initParamScrub() {
  // Floating value readout, positioned above the field (below when clipped
  // at the top) and offset from the cursor so the value stays visible.
  const tip = document.createElement("div");
  tip.className = "scrub-tip";
  tip.setAttribute("aria-hidden", "true");
  tip.hidden = true;
  document.body.appendChild(tip);
  const showTip = (el, clientX) => {
    tip.textContent = el.value;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const x = Math.min(Math.max(4, clientX + 16), window.innerWidth - tw - 4);
    let y = r.top - th - 8;
    if (y < 4) y = r.bottom + 8;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  };
  const hideTip = () => { tip.hidden = true; };

  // A field is a scrub/step target only if it declares numeric intent via a
  // range/step attribute (data-min/max/step, or bare min/max/step). This is
  // the reliable discriminator: several .param-val inputs are free text
  // (ADetailer prompts, the save/gallery folder paths) and their values can
  // start with a digit, so a parseFloat("2 girls…") test would wrongly steal
  // arrow keys and drag-scrub and overwrite the text. Every numeric field
  // carries these attributes (added in index.html); text fields do not.
  const _hasNumericAttrs = (el) =>
    el.dataset.min != null || el.dataset.max != null || el.dataset.step != null ||
    el.hasAttribute("min") || el.hasAttribute("max") || el.hasAttribute("step");
  const isNumericVal = (el) =>
    el.type !== "number" && _hasNumericAttrs(el) && Number.isFinite(parseFloat(el.value));

  for (const el of document.querySelectorAll("input.param-val")) {
    if (!isNumericVal(el)) continue;
    el.classList.add("scrubbable");
    let dragStartX = 0, dragStartVal = 0, dragged = false, pointerId = null;

    el.addEventListener("pointerdown", e => {
      if (document.activeElement === el) return; // already editing, don't scrub
      e.preventDefault();
      dragStartX = e.clientX;
      dragStartVal = parseFloat(el.value) || 0;
      dragged = false;
      pointerId = e.pointerId;
      el.setPointerCapture(e.pointerId);
      el.classList.add("scrubbing");
    });

    el.addEventListener("pointermove", e => {
      if (!el.classList.contains("scrubbing")) return;
      const dx = e.clientX - dragStartX;
      if (Math.abs(dx) < 3 && !dragged) return;
      dragged = true;
      const def = _paramScrubDef(el);
      let v;
      if (Number.isFinite(def.min) && Number.isFinite(def.max)) {
        // Sensitivity: ~250px drag covers the full range for any parameter
        const sensitivity = (def.max - def.min) / 250;
        v = dragStartVal + Math.round(dx * sensitivity / def.step) * def.step;
      } else {
        // No full range — one step per 4px of drag
        v = dragStartVal + Math.round(dx / 4) * def.step;
      }
      _paramScrubApply(el, v, def);
      showTip(el, e.clientX);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });

    el.addEventListener("pointerup", e => {
      if (!el.classList.contains("scrubbing")) return;
      el.classList.remove("scrubbing");
      hideTip();
      if (pointerId !== null) { try { el.releasePointerCapture(pointerId); } catch {} pointerId = null; }
      if (!dragged) {
        // Click — focus the input for manual typing
        el.focus();
        el.select();
      } else {
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  }

  // Arrow-key stepping — the inputs are type="text", so there is no native
  // stepping. Delegated so it covers every numeric .param-val uniformly.
  document.addEventListener("keydown", e => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const el = e.target;
    if (!(el instanceof HTMLInputElement)) return;
    if (!el.classList.contains("param-val") || !isNumericVal(el)) return;
    e.preventDefault();
    const def = _paramScrubDef(el);
    const dir = e.key === "ArrowUp" ? 1 : -1;
    const cur = parseFloat(el.value) || 0;
    _paramScrubApply(el, cur + dir * def.step * (e.shiftKey ? 10 : 1), def);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

// THE BOOT RESTORE, AS ONE SIGNAL. studio-model-controls.js (loaded after this
// file) restores the remembered model dropdowns. It waits for this and stands
// down when the session put a model back: the two restores used to run
// independently, and the remembered one -- updated only by a hand pick in the
// dropdown -- re-selected an old SDXL checkpoint over the session's Anima one
// (the owner, 2026-10-15). Resolves with `{ sessionModel }` once Defaults and
// the session have been applied, whatever happened.
let _bootRestoreDone = null;
window._studioBootRestore = new Promise((resolve) => { _bootRestoreDone = resolve; });

async function init() {
  console.log("[Studio] Standalone UI initializing...");

  // Preferences must be available before bindUI() — many handlers
  // initialize their controls from persisted values. ?reset has to run
  // first so a reset boot can't load the state it just deleted.
  await _handleEmergencyResetIfRequested();
  try { await window.Prefs?.load(); } catch (_) {}
  window.Shortcuts?.reloadFromPrefs?.();

  bindUI();
  KleinReferences.bind();
  ControlNetPanel.bind();
  HiresModel.bind();
  Refiner.bind();
  _initParamScrub();

  // Add initial history entry
  addHistoryEntry("Session started");

  // Connect WebSocket for progress
  Progress.connect();
  Progress.onProgress(handleProgress);

  // If gen finished while tab was hidden, hide preview when user returns
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && State._deferPreviewHide) _hidePreview();
    // Update backend preview demand: a hidden tab doesn't need previews
    // decoded, so the backend can skip that work while we're backgrounded.
    if (window.Progress) window.Progress.sendPreviewConfig();
  });

  // Populate dropdowns from API
  await populateDropdowns();

  // Load saved workflow defaults (must run AFTER dropdowns are populated)
  // _applyDefaults handles canvas resize and status bar updates
  let _hadStoredConfig = false;
  try {
    if (typeof window._studioLoadDefaults === "function") {
      _hadStoredConfig = await window._studioLoadDefaults();
      // ON2: an install with saved defaults is not a first run.
      window.__studioHadStoredConfig = !!_hadStoredConfig;
    } else {
      // No defaults — set initial status from input values
      const w = parseInt(document.getElementById("paramWidth")?.value) || 768;
      const h = parseInt(document.getElementById("paramHeight")?.value) || 768;
      StatusBar.setDimensions(w, h);
    }
  } finally {
    _bootRestoreDone({ sessionModel: !!window._studioSessionRestoredModel });
  }

  // Folder paths persist immediately via server-backed preferences
  // (machine config, not per-image workflow). Re-apply after defaults load
  // so the most recent user choice wins regardless of whether "Save
  // Defaults" was clicked. These are inert strings — trusting a folder
  // remains a separate explicit action.
  try {
    const _sd = window.Prefs?.get("save_dir");
    if (_sd != null) {
      const el = document.getElementById("settingSaveDir");
      if (el) el.value = _sd;
      State.saveDir = String(_sd).trim();
    }
    const _st = window.Prefs?.get("save_tree");
    if (_st != null) {
      const tree = _st === "neo" ? "neo" : "studio";
      const el = document.getElementById("settingSaveTree");
      if (el) el.value = tree;
      State.saveTree = tree;
    }
    const _np = window.Prefs?.get("name_pattern");
    if (_np != null) {
      const el = document.getElementById("settingNamePattern");
      if (el) el.value = _np;
      State.namePattern = String(_np).trim();
      _renderNamePatternPreview();
    }
    const _gf = window.Prefs?.get("gallery_folder");
    if (_gf != null) {
      const el = document.getElementById("settingGalleryFolder");
      if (el) el.value = _gf;
      State.galleryFolder = String(_gf).trim();
    }
  } catch (_) {}

  // Load extension bridge manifest and render controls
  await ExtensionBridge.load();

  // Initialize theme switcher
  ThemeSwitcher.init();
  GenStatusMirror.init();
  OptionsDock.init();

  // Initialize layout preset switcher (WP-L1) — must run after bindUI so
  // the accordion handlers and output-gallery bindings already exist.
  LayoutSwitcher.init();

  // Remembered block/section collapse states apply after the layout so
  // they win over both markup defaults and defaults-restored state.
  _applyStoredCollapseState();

  // Update check is manual — use the "Check for Updates" button in Settings.

  // Colorblind mode
  {
    const cbSel = document.getElementById("settingColorblind");
    if (cbSel) {
      const saved = localStorage.getItem("studio-colorblind") || "";
      if (saved) {
        document.documentElement.setAttribute("data-cb", saved);
        cbSel.value = saved;
      }
      cbSel.addEventListener("change", () => {
        const val = cbSel.value;
        if (val) {
          document.documentElement.setAttribute("data-cb", val);
        } else {
          document.documentElement.removeAttribute("data-cb");
        }
        localStorage.setItem("studio-colorblind", val);
      });
    }
  }

  // Interface language (Phase 0 — picker is wired but no strings are
  // instrumented yet, so switching only flips the stored locale and
  // fires the i18n:change event. Phase 1 fills in translations.)
  {
    const localeSel = document.getElementById("settingLocale");
    if (localeSel && window.I18N) {
      // Reflect the current locale once i18n boot has finished honoring
      // URL ?locale → localStorage → navigator detection. Until then
      // the dropdown shows its HTML default (English).
      Promise.resolve(window.I18N.ready).then(() => {
        localeSel.value = window.I18N.getLocale();
      });
      localeSel.addEventListener("change", () => {
        window.I18N.setLocale(localeSel.value);
      });
    }
  }

  // Prompt autocomplete: enable toggle + tag source picker. Persisted via
  // localStorage; the TagComplete module reads the same keys at boot for
  // first-paint correctness, then app.js drives runtime changes.
  //
  // The .toggle-track class has a global click handler (see top of this
  // module) that flips its "on" class — read state AFTER it runs rather
  // than predicting and re-toggling, otherwise the two handlers cancel.
  {
    // Cleanup-on-generate (payload-only prompt normalization, default ON)
    const pcToggle = document.getElementById("togglePromptCleanup");
    if (pcToggle) {
      const enabled = localStorage.getItem("studio-prompt-cleanup") !== "0";
      pcToggle.classList.toggle("on", enabled);
      State.promptCleanup = enabled;
      pcToggle.addEventListener("click", () => {
        State.promptCleanup = pcToggle.classList.contains("on");
        localStorage.setItem("studio-prompt-cleanup", State.promptCleanup ? "1" : "0");
      });
    }

    const tacToggle = document.getElementById("toggleTagAutocomplete");
    const tacSource = document.getElementById("settingTagSource");
    if (tacToggle) {
      const enabled = localStorage.getItem("studio-tac-enabled") !== "0";
      tacToggle.classList.toggle("on", enabled);
      tacToggle.addEventListener("click", () => {
        const on = tacToggle.classList.contains("on");
        localStorage.setItem("studio-tac-enabled", on ? "1" : "0");
        if (window.TagComplete) window.TagComplete.setEnabled(on);
        if (typeof showToast === "function") {
          showToast(on
            ? I18N.t("toast.tagAutocomplete.enabled", "Tag autocomplete enabled")
            : I18N.t("toast.tagAutocomplete.disabled", "Tag autocomplete disabled"),
            "info");
        }
      });
    }
    if (tacSource) {
      const saved = localStorage.getItem("studio-tac-source");
      if (saved) tacSource.value = saved;
      tacSource.addEventListener("change", async () => {
        const choice = tacSource.value;
        localStorage.setItem("studio-tac-source", choice);
        if (!window.TagComplete) return;
        const labels = {
          danbooru: "Danbooru", e621: "e621",
          danbooru_e621_merged: "Danbooru + e621", derpibooru: "Derpibooru",
        };
        const result = await window.TagComplete.setSource(choice);
        if (typeof showToast !== "function") return;
        if (result && result.count > 0) {
          showToast(
            I18N.t("toast.tagSource.loaded", "Loaded {count} tags from {source}")
              .replace("{count}", result.count.toLocaleString())
              .replace("{source}", labels[result.source] || result.source),
            "success");
        } else {
          showToast(
            I18N.t("toast.tagSource.failed", "Could not load {source} — is the CSV bundled?")
              .replace("{source}", labels[choice] || choice),
            "error");
        }
      });
    }
  }

  // Civitai metadata lookup — default OFF. The browser uses
  // window.StudioCivitai.enabled() to gate fetch buttons / disclosure.
  {
    const civToggle = document.getElementById("toggleCivitaiLookup");
    const _isOn = () => localStorage.getItem("studio-civitai-enabled") === "1";
    if (civToggle) {
      civToggle.classList.toggle("on", _isOn());
      civToggle.addEventListener("click", () => {
        const on = civToggle.classList.contains("on");
        localStorage.setItem("studio-civitai-enabled", on ? "1" : "0");
        if (typeof showToast === "function") {
          showToast(on
            ? I18N.t("toast.civitai.enabled", "Civitai lookup enabled")
            : I18N.t("toast.civitai.disabled", "Civitai lookup disabled"),
            "info");
        }
        // Notify the LoRA browser so it can show/hide fetch controls.
        window.dispatchEvent(new CustomEvent("studio-civitai-toggle", { detail: { enabled: on } }));
      });
    }
    window.StudioCivitai = {
      enabled: _isOn,
    };
  }

  // Reduced motion
  {
    const motionSel = document.getElementById("settingMotion");
    if (motionSel) {
      const saved = localStorage.getItem("studio-motion") || "";
      if (saved) {
        document.documentElement.setAttribute("data-motion", saved);
        motionSel.value = saved;
      }
      motionSel.addEventListener("change", () => {
        const val = motionSel.value;
        if (val) {
          document.documentElement.setAttribute("data-motion", val);
        } else {
          document.documentElement.removeAttribute("data-motion");
        }
        localStorage.setItem("studio-motion", val);
      });
    }
  }

  // Panel collapse toggle
  {
    const btn = document.getElementById("panelCollapseBtn");
    const panel = document.getElementById("panelRight");
    if (btn && panel) {
      const _applyCollapse = (collapsed) => {
        panel.classList.toggle("collapsed", collapsed);
        btn.classList.toggle("collapsed", collapsed);
        localStorage.setItem("studio-panel-collapsed", collapsed ? "1" : "");
      };
      // Restore saved state
      if (localStorage.getItem("studio-panel-collapsed") === "1") _applyCollapse(true);
      // Notify canvas after transition
      panel.addEventListener("transitionend", () => {
        window.dispatchEvent(new Event("resize"));
      });
      btn.addEventListener("click", () => {
        _applyCollapse(!panel.classList.contains("collapsed"));
      });
      // Keyboard shortcut: backslash
      document.addEventListener("keydown", (e) => {
        if (e.key === "\\" && !e.ctrlKey && !e.altKey && !e.metaKey &&
            !["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) &&
            !e.target.isContentEditable) {
          e.preventDefault();
          _applyCollapse(!panel.classList.contains("collapsed"));
        }
      });
    }
  }

  // Resizable right panel divider
  {
    const divider = document.getElementById("panelDivider");
    const panel = document.getElementById("panelRight");
    if (divider && panel) {
      const MIN_W = 320;
      const SMALL_SCREEN = 900;
      const _maxW = () => Math.min(720, Math.floor(window.innerWidth * 0.5));
      const _isSmall = () => window.innerWidth < SMALL_SCREEN;
      const _isCollapsed = () => panel.classList.contains("collapsed");
      const _clearWidth = () => { panel.style.width = ""; };
      const _applyWidth = (w) => {
        // While collapsed, inline width would shadow the CSS rule
        // `.panel-right.collapsed { width: 0 }` and the panel would stay
        // open. Leave it cleared and re-apply on expand.
        if (_isCollapsed()) return;
        if (_isSmall()) { _clearWidth(); return; }
        const clamped = Math.max(MIN_W, Math.min(_maxW(), w));
        panel.style.width = clamped + "px";
      };
      // Restore saved width (no-op while collapsed)
      const _restoreSaved = () => {
        if (_isCollapsed()) { _clearWidth(); return; }
        const saved = parseFloat(localStorage.getItem("studio-panel-right-width") || "");
        if (!isNaN(saved) && saved > 0) _applyWidth(saved);
        else _clearWidth();
      };
      _restoreSaved();
      // Re-clamp on viewport resize
      window.addEventListener("resize", () => {
        if (_isCollapsed()) return;
        if (_isSmall()) { _clearWidth(); return; }
        const saved = parseFloat(localStorage.getItem("studio-panel-right-width") || "");
        if (!isNaN(saved) && saved > 0) _applyWidth(saved);
      });
      // Drag to resize
      divider.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        if (_isCollapsed()) return;
        if (_isSmall()) return;
        e.preventDefault();
        const startX = e.clientX;
        const startW = panel.getBoundingClientRect().width;
        divider.classList.add("dragging");
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        // Suppress panel width transition during drag for snappiness
        const prevTransition = panel.style.transition;
        panel.style.transition = "none";
        const onMove = (ev) => {
          // Divider is to the LEFT of the panel, so dragging right shrinks the panel
          const newW = startW - (ev.clientX - startX);
          _applyWidth(newW);
        };
        const onUp = () => {
          document.removeEventListener("mousemove", onMove);
          document.removeEventListener("mouseup", onUp);
          divider.classList.remove("dragging");
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          panel.style.transition = prevTransition;
          const finalW = panel.getBoundingClientRect().width;
          localStorage.setItem("studio-panel-right-width", String(Math.round(finalW)));
          window.dispatchEvent(new Event("resize"));
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
      });
      // Double-click to reset
      divider.addEventListener("dblclick", () => {
        if (_isCollapsed()) return;
        localStorage.removeItem("studio-panel-right-width");
        _clearWidth();
        window.dispatchEvent(new Event("resize"));
      });
      // Sync divider visibility AND inline width to the collapsed class.
      // The collapse button (above) only toggles the class; without
      // clearing inline width here, a dragged/restored width would shadow
      // `.panel-right.collapsed { width: 0 }` and the panel wouldn't
      // actually collapse. MutationObserver callbacks run as microtasks
      // before the next layout, so there's no visible flicker.
      let _wasCollapsed = _isCollapsed();
      const _syncCollapseState = () => {
        const collapsed = _isCollapsed();
        divider.classList.toggle("hidden", collapsed);
        if (collapsed === _wasCollapsed) return;
        _wasCollapsed = collapsed;
        if (collapsed) _clearWidth();
        else _restoreSaved();
      };
      _syncCollapseState();
      new MutationObserver(_syncCollapseState).observe(panel, {
        attributes: true, attributeFilter: ["class"],
      });
    }
  }

  // UX-013: Initial VRAM readout + slow poll (every 30s)
  _refreshVRAM();
  setInterval(_refreshVRAM, 30000);

  // FR-001: Credits accordion
  // ---- Add contributors here ----
  const CREDITS = [
    { name: "SnekySnek", role: "VRAM Unloading, Civitai Metadata Lookup" },
    { name: "Railer", role: "Session Save, LoRA Stack, Resizable Side Panel, UI Polish" },
    { name: "LeFrenchy", role: "Beta Testing" },
  ];
  // --------------------------------
  const creditsList = document.getElementById("creditsList");
  if (creditsList) {
    creditsList.innerHTML = CREDITS.map(c =>
      `<div><strong style="color:var(--text-2);">${c.name}</strong> <span style="color:var(--text-4);">&mdash; ${c.role}</span></div>`
    ).join("");
  }
  // Third-party components, as docs/studio/THIRD_PARTY_NOTICES.md lists them
  // (licensing pass, 2026-10-20). Names and licences stay in English, as the
  // contributor list above does.
  const COMPONENTS = [
    { name: "Forge Neo", role: "engine, by Haoming02 (AGPL-3.0)" },
    { name: "Stable Diffusion WebUI Forge / WebUI", role: "by lllyasviel and AUTOMATIC1111 (AGPL-3.0)" },
    { name: "ComfyUI", role: "model and memory code, by Comfy Org (GPL-3.0)" },
    { name: "TrackImage", role: "the Gallery, by Moritz" },
    { name: "Krita", role: "brush, Smart Patch and Develop algorithms (GPL / LGPL)" },
    { name: "ADetailer detectors", role: "by Bingsu (Apache-2.0)" },
    { name: "MobileSAM", role: "word masks, by Chaoning Zhang et al. (Apache-2.0)" },
    { name: "Remacri", role: "upscaler, by FoolhardyVEVO" },
    { name: "ag-psd", role: "PSD files, by Agamnentzar (MIT)" },
    { name: "Playfair Display", role: "font (SIL OFL 1.1)" },
    { name: "DM Sans", role: "interface font (SIL OFL 1.1)" },
    { name: "JetBrains Mono", role: "number font (SIL OFL 1.1)" },
  ];
  const creditsComponents = document.getElementById("creditsComponents");
  if (creditsComponents) {
    creditsComponents.innerHTML = COMPONENTS.map(c =>
      `<div><strong style="color:var(--text-2);">${c.name}</strong> <span style="color:var(--text-4);">&mdash; ${c.role}</span></div>`
    ).join("");
  }
  document.getElementById("creditsToggle")?.addEventListener("click", () => {
    const body = document.getElementById("creditsBody");
    const arrow = document.querySelector("#creditsToggle .collapse-arrow");
    if (body) body.style.display = body.style.display === "none" ? "" : "none";
    if (arrow) arrow.classList.toggle("open");
  });

  // Post-init canvas health check — fix corrupted state from bad session data
  if (window.StudioCore) {
    const S = window.StudioCore.state;
    if (S.activeLayerIdx == null || S.activeLayerIdx < 0 || S.activeLayerIdx >= S.layers.length) {
      const fixed = Math.max(0, S.layers.findIndex(l => l.type === "paint"));
      console.warn(`[Studio] Canvas health check: activeLayerIdx was ${S.activeLayerIdx}, reset to ${fixed}`);
      S.activeLayerIdx = fixed;
    }
    if (!S.layers.length) {
      console.error("[Studio] Canvas health check: no layers exist — reinitializing");
      const ref = StudioCore.makeLayer("Background", "reference");
      ref.ctx.fillStyle = "#fff"; ref.ctx.fillRect(0, 0, S.W, S.H);
      S.layers.push(ref);
      S.layers.push(StudioCore.makeLayer("Layer 1", "paint"));
      S.activeLayerIdx = 1;
      StudioCore.composite();
    }
  }

  // The first run lives in education.js (ON2): one screen about the owner's
  // models, then an optional look around. The preferences card it replaced
  // is gone (owner decision 4): Studio's defaults apply, a one-time note
  // says where the first picture was saved, and every choice is in Settings.

  console.log("[Studio] Ready");
}

// ═══════════════════════════════════════════
// EMERGENCY RESET — ?reset in URL nukes corrupted state
// ═══════════════════════════════════════════
// Runs at the top of init(), before Prefs.load(), so the server-side
// preference file is wiped before the first GET could cache stale state.
// Defaults, layout files, and trusted roots live elsewhere and are kept.

async function _handleEmergencyResetIfRequested() {
  if (!new URLSearchParams(window.location.search).has("reset")) return;
  const keys = Object.keys(localStorage).filter(k => k.startsWith("studio"));
  keys.forEach(k => localStorage.removeItem(k));
  try {
    await fetch("/studio/prefs", { method: "DELETE" });
  } catch (err) {
    console.warn("[Studio] Emergency reset: server preference delete failed", err);
  }
  try { window.Prefs?._clearLoadedStateForReset?.(); } catch (_) {}
  console.warn(`[Studio] Emergency reset: cleared ${keys.length} localStorage keys and server prefs`);
  // Strip ?reset from URL so it doesn't fire on every reload
  const url = new URL(window.location);
  url.searchParams.delete("reset");
  window.history.replaceState({}, "", url);
}

// ═══════════════════════════════════════════
// TOKEN COUNTER — live token + BREAK chunk display
// ═══════════════════════════════════════════

const TokenCounter = {
  _tokenTimer: null,

  /** Debounced count — fires 300ms after typing stops */
  scheduleTokenCount() {
    clearTimeout(this._tokenTimer);
    this._tokenTimer = setTimeout(() => this.updateTokenCount(), 300);
  },

  async updateTokenCount() {
    const prompt = document.getElementById("paramPrompt")?.value || "";
    const el = document.getElementById("tokenCount");
    if (!el) return;

    if (!prompt.trim()) {
      el.textContent = "";
      el.className = "token-count";
      return;
    }

    // Anima has one 512-slot sequence, not CLIP's 75-token chunks, so a BREAK
    // count would describe something that does not happen (EM1). In Studio
    // weights BREAK is dropped outright; Neo-compatible keeps Neo's tokens.
    if (window.AnimaEmphasis && AnimaEmphasis.isAnima() && /\bBREAK\b/.test(prompt)) {
      el.textContent = AnimaEmphasis.mode === "neo"
        ? _i18n("anima.emphasis.breakNeo", "BREAK is not a separator on Anima")
        : _i18n("anima.emphasis.breakStudio", "BREAK has no effect on Anima");
      el.className = "token-count note";
      return;
    }

    try {
      const r = await fetch(API.base + "/studio/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      if (!r.ok) return;
      const data = await r.json();
      const chunks = data.chunks || 1;

      // No model loaded — show chunk count only (honest "tokens unknown" state)
      if (data.tokens_l === null && data.tokens_g === null) {
        el.textContent = chunks > 1 ? `${chunks} chunks` : "";
        el.className = "token-count";
        return;
      }

      // CLIP-L only (SD1.5) or CLIP-L+G (SDXL) — use whichever is larger
      const tL = data.tokens_l ?? 0;
      const tG = data.tokens_g ?? 0;
      const count = Math.max(tL, tG);

      let label = `${count} tok`;
      if (chunks > 1) label += ` · ${chunks} chunks`;

      el.textContent = label;
      const perChunk = count / chunks;
      el.className = "token-count" + (perChunk > 150 ? " over" : perChunk > 70 ? " warn" : "");
    } catch (_) {
      // Endpoint not available — fail silently
    }
  },
};

// Expose shared objects for modules (Workshop, etc.)
window.API = API;
window.State = State;
window.StatusBar = StatusBar;
window.populateDropdowns = populateDropdowns;
window.Progress = Progress;
window.showToast = showToast;
window.ExtensionBridge = ExtensionBridge;
window.UpdateBanner = UpdateBanner;
window.LayoutSwitcher = LayoutSwitcher;
window.LayoutBlocks = LayoutBlocks;
window.SessionStrip = SessionStrip;
window.LayoutManager = LayoutManager;
window.Customizer = Customizer;

// ═══════════════════════════════════════════
// SETTINGS PAGE NAVIGATION
// ═══════════════════════════════════════════
// Settings is a top-level app page (see module-system.js). This is the
// supported way to send the user there — optionally scrolling to and
// briefly highlighting a specific setting group. Safe to call before the
// module system has loaded (returns without throwing).
window.openStudioSettings = function openStudioSettings(sectionId) {
  const activated = window.StudioModules?.activateApp("settings");
  if (activated === false) return;

  if (!sectionId) return;

  requestAnimationFrame(() => {
    const target = document.getElementById(sectionId);
    if (!target) return;

    target.scrollIntoView({ behavior: "smooth", block: "start" });
    target.classList.add("settings-attention");
    setTimeout(() => target.classList.remove("settings-attention"), 1200);
  });
};

// Refresh display-only Settings state when the page becomes active. The
// shortcuts table can be rebound elsewhere; re-render it so it shows live
// bindings. Deliberately does NOT re-run init/bindUI/preference loading —
// those bind once at boot.
window.addEventListener("studio:app-activated", (event) => {
  if (event.detail?.id !== "settings") return;
  window.Shortcuts?.renderSettings?.();
});

// Go
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
