/**
 * Forge Studio — Canvas UI (Standalone)
 * by ToxicHost & Moritz
 *
 * Phase 2: DOM integration for canvas-core.js.
 * All event listeners, panel rendering, cursor drawing, and viewport sync.
 * Requires StudioCore (canvas-core.js) to be loaded first.
 */
(function () {
"use strict";

// i18n helper — runtime-built strings pass their English source through
// _i18n(). Used for region hints, inpaint feedback, confirm dialogs, etc.
function _i18n(key, fallback, params) {
  return (window.I18N && window.I18N.t) ? window.I18N.t(key, fallback, params) : fallback;
}

const C = window.StudioCore;
if (!C) { console.error("[StudioUI] StudioCore not loaded!"); return; }
const S = C.state;

// ========================================================================
// VIEWPORT SYNC
// ========================================================================
function syncCanvasToViewport() {
    const vp = document.getElementById("studio-viewport");
    if (!vp || !S.canvas) return;
    const rect = vp.getBoundingClientRect();
    // If the viewport is hidden (e.g. on Workshop tab), rect is 0×0 —
    // don't resize the display canvas to 100×100. Just bail out.
    if (rect.width < 10 || rect.height < 10) return;
    const cssW = Math.max(100, Math.round(rect.width));
    const cssH = Math.max(100, Math.round(rect.height));
    // Backing buffer is CSS × DPR for HiDPI sharpness. Capped at 3 so
    // 4K @ 4× DPR doesn't quadruple memory. zoom.scale / zoom.ox /
    // zoom.oy stay in CSS units; applyDisplayTransform() applies the
    // DPR multiplier when drawing to the display canvas.
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const bufW = Math.round(cssW * dpr);
    const bufH = Math.round(cssH * dpr);
    if (S.canvas.width !== bufW || S.canvas.height !== bufH
            || S.viewportCssW !== cssW || S.viewportCssH !== cssH) {
        S.canvas.width = bufW;
        S.canvas.height = bufH;
        S.canvas.style.width = cssW + "px";
        S.canvas.style.height = cssH + "px";
        S.canvas.style.display = "block";
        S.displayDpr = dpr;
        S.viewportCssW = cssW;
        S.viewportCssH = cssH;
        C.composite();
    }
}

function updateStatus() {
    const el = document.getElementById("canvasStatus");
    if (el) el.innerHTML = S.W + " &times; " + S.H + " &ensp; " + Math.round(S.zoom.scale * 100) + "%";
    const dims = document.getElementById("statusDims");
    if (dims) dims.innerHTML = S.W + " &times; " + S.H;
}

// ========================================================================
// TOOL SWITCHING
// ========================================================================
// Per-tool brush settings memory
var _TOOL_SETTINGS_KEY = "studio-tool-settings";
var _toolSettingsDefaults = {
    mask: { brushSize: 20, brushSizeMode: "relative", smoothing: 4, maskOperation: "add" },
    brush:   { brushSize: 20, brushOpacity: 1.0, brushHardness: 1.0, smoothing: 4, toolStrength: 0.5 },
    eraser:  { brushSize: 20, brushOpacity: 1.0, brushHardness: 1.0, smoothing: 4, toolStrength: 0.5 },
    smudge:  { brushSize: 20, brushOpacity: 1.0, brushHardness: 0.5, smoothing: 4, toolStrength: 0.5 },
    blur:    { brushSize: 30, brushOpacity: 1.0, brushHardness: 0.5, smoothing: 4, toolStrength: 0.5 },
    dodge:   { brushSize: 20, brushOpacity: 1.0, brushHardness: 0.5, smoothing: 4, toolStrength: 0.3 },
    clone:   { brushSize: 20, brushOpacity: 1.0, brushHardness: 1.0, smoothing: 4, toolStrength: 0.5 },
    liquify: { brushSize: 30, brushOpacity: 1.0, brushHardness: 0.5, smoothing: 4, toolStrength: 0.5, liquifySpacing: 0.2, liquifyMode: "move" },
    pixelate: { brushSize: 30, brushOpacity: 1.0, brushHardness: 1.0, smoothing: 4, toolStrength: 0.5 },
    shape:   { brushSize: 3,  brushOpacity: 1.0, brushHardness: 1.0, smoothing: 0, toolStrength: 0.5 },
};
var _toolSettings = (function() {
    try {
        var saved = JSON.parse(localStorage.getItem(_TOOL_SETTINGS_KEY));
        if (saved && typeof saved === "object") {
            // Merge saved over defaults so new tools get defaults
            var merged = {};
            for (var k in _toolSettingsDefaults) merged[k] = Object.assign({}, _toolSettingsDefaults[k], saved[k] || {});
            return merged;
        }
    } catch (e) {}
    return JSON.parse(JSON.stringify(_toolSettingsDefaults));
})();
var _prevTool = null;
var _brushSettingTools = ["brush", "eraser", "smudge", "blur", "dodge", "clone", "liquify", "pixelate", "shape"];
var _brushResizing = null; // { startX, startY, startSize } — active during shift-drag resize

function _persistToolSettings() {
    try { localStorage.setItem(_TOOL_SETTINGS_KEY, JSON.stringify(_toolSettings)); } catch (e) {}
}

// Save current tool on page close so last-used settings survive restart
window.addEventListener("beforeunload", function() {
    _saveToolSettings(S.tool);
});

// Apply saved brush settings at startup (brush is default tool)
(function() {
    var saved = _toolSettings.brush;
    if (saved) {
        // Mode first. A restored size without its mode is a different brush,
        // and this runs before the owner can see anything is wrong.
        S.brushSizeMode = saved.brushSizeMode === "document_pixels"
            ? "document_pixels" : "relative";
        S.brushSize = saved.brushSize;
        S.brushOpacity = saved.brushOpacity;
        S.brushHardness = saved.brushHardness;
        S.smoothing = saved.smoothing;
        S.toolStrength = saved.toolStrength;
    }
})();

function _saveToolSettings(tool) {
    if (tool === "mask") {
        _toolSettings.mask = { brushSize: S.brushSize, brushSizeMode: S.brushSizeMode,
            smoothing: S.smoothing, maskOperation: S.maskOperation };
        _persistToolSettings(); return;
    }
    if (!_brushSettingTools.includes(tool)) return;
    _toolSettings[tool] = {
        brushPreset: S.brushPreset,
        presetName: document.getElementById("brushPresetPicker")?.value || "",
        pressureSensitivity: S.pressureSensitivity, pressureAffects: S.pressureAffects,
        brushDynamics: Object.assign({}, S.brushDynamics), symmetry: S.symmetry,
        brushSize: S.brushSize,
        brushOpacity: S.brushOpacity,
        // Flow is no longer saved: the owner scrapped the control (V2 sign-off
        // round 1). A setting saved before that is migrated on restore.
        brushBuildup: S.brushBuildup,
        brushHardness: S.brushHardness,
        smoothing: S.smoothing,
        toolStrength: S.toolStrength,
        brushAngle: S.brushAngle,
        brushTaperIn: S.brushTaperIn,
        brushRatio: S.brushRatio,
        brushSpikes: S.brushSpikes,
        brushFalloff: S.brushFalloff,
        brushDensity: S.brushDensity,
        // Travels WITH brushSize, never apart from it. A literal 5 and a
        // relative 5 are different marks, so restoring one tool's size under
        // another tool's mode would resize the owner's brush behind their
        // back -- a 5 that meant five pixels coming back as a 5 that means
        // eighty.
        brushSizeMode: S.brushSizeMode,
        // THE FIVE THIS SESSION ADDED, and forgot to save here.
        //
        // Found by the BE15 acceptance journey rather than by any package's
        // own tests: after an F5 the DOCUMENT's paper came back exactly --
        // BE10's chain works at all five of its stages -- and the BRUSH came
        // back with no tooth, because this function saves fourteen fields and
        // none of these.
        //
        // The consequence is quiet: switch Brush to Eraser and back, and Size,
        // Opacity, Flow, Hardness, Smoothing, Angle, Taper, Ratio, Spikes,
        // Falloff and Density all return while the tooth, the curves and the
        // pixel methods do not. The brush is a different brush and nothing
        // says so.
        //
        // Curves are COPIED, for the reason BE11 gives at `applyBrushPreset`:
        // a shared array would let a later edit reach a saved setting, and a
        // saved setting is exactly the thing an owner expects to stay put.
        brushGrain: S.brushGrain,
        // P. Travels with the tooth it shapes: a Pencil restored without it
        // would answer the paper like Legacy's linear reveal.
        brushMaterial: S.brushMaterial,
        brushCurves: (S.brushCurves || []).map(r => Object.assign({}, r)),
        brushAirbrush: S.brushAirbrush,
        brushAliased: S.brushAliased,
        brushPixelPerfect: S.brushPixelPerfect,
        // CT10 Paint Mixer.
        brushMixOn: S.brushMixOn,
        brushMix: S.brushMix
    };
    if (tool === "liquify") {
        _toolSettings[tool].liquifySpacing = S.liquifySpacing;
        _toolSettings[tool].liquifyMode = S.liquifyMode;
    }
    _persistToolSettings();
}

function _restoreToolSettings(tool) {
    if (tool === "mask") {
        const saved = _toolSettings.mask;
        S.brushSize = saved.brushSize; S.brushSizeMode = saved.brushSizeMode === "document_pixels" ? "document_pixels" : "relative";
        S.smoothing = saved.smoothing; S.maskOperation = saved.maskOperation === "subtract" ? "subtract" : "add";
        S.brushPreset = "round"; S.brushOpacity = 1; S.brushFlow = 1; S.brushHardness = 1;
        S.brushBuildup = false; S.brushAngle = 0; S.brushTaperIn = 0; S.brushRatio = 1;
        S.brushSpikes = 2; S.brushFalloff = "default"; S.brushDensity = 1; S.brushGrain = 0; S.brushMaterial = null;
        S.brushCurves = []; S.brushAirbrush = false; S.brushAliased = false; S.brushPixelPerfect = false;
        S.brushMixOn = false;
        S.pressureSensitivity = false; S.pressureAffects = "none"; S.symmetry = "none";
        S.brushDynamics = { sizeJitter: 0, opacityJitter: 0, scatter: 0, rotationJitter: 0, followStroke: false, spacing: 0.08 };
        return;
    }
    if (!_brushSettingTools.includes(tool)) return;
    var saved = _toolSettings[tool];
    if (!saved) return;
    S.brushPreset = saved.brushPreset ?? "round";
    S.pressureSensitivity = saved.pressureSensitivity ?? false;
    S.pressureAffects = saved.pressureAffects ?? "none";
    S.brushDynamics = Object.assign({ sizeJitter: 0, opacityJitter: 0, scatter: 0, rotationJitter: 0, followStroke: true, spacing: 0.08 }, saved.brushDynamics || {});
    S.symmetry = saved.symmetry ?? "none";
    const picker = document.getElementById("brushPresetPicker");
    if (picker) picker.value = saved.presetName || "";
    // Mode first, and defaulted rather than assumed: settings saved before
    // this field existed carry no mode, and those are all relative brushes.
    S.brushSizeMode = saved.brushSizeMode === "document_pixels"
        ? "document_pixels" : "relative";
    S.brushSize = saved.brushSize;
    S.brushOpacity = saved.brushOpacity;
    S.brushHardness = saved.brushHardness;
    S.smoothing = saved.smoothing;
    S.toolStrength = saved.toolStrength;
    // FLOW WAS SCRAPPED (owner, V2 sign-off round 1). A setting saved while it
    // was a control carries one: fold it into Opacity, exactly as the presets
    // were folded, so a saved Soft Round keeps its strength. `??`, not `||`: a
    // saved Flow of 0.01 was a deliberate choice. The saved record is updated
    // in place, so switching tools back and forth cannot fold it twice.
    const savedFlow = saved.brushFlow ?? 1.0;
    if (savedFlow !== 1 && typeof S.brushOpacity === "number") {
        S.brushOpacity = S.brushOpacity * savedFlow;
        saved.brushOpacity = S.brushOpacity;
    }
    delete saved.brushFlow;
    S.brushFlow = 1;
    S.brushBuildup = saved.brushBuildup ?? false;
    S.brushAngle = saved.brushAngle ?? 0;
    S.brushTaperIn = saved.brushTaperIn ?? 0;
    S.brushRatio = saved.brushRatio ?? 1.0;
    S.brushSpikes = saved.brushSpikes ?? 2;
    S.brushFalloff = saved.brushFalloff ?? "default";
    S.brushDensity = saved.brushDensity ?? 1.0;
    // `??` throughout, for the reason the Flow line above gives: a saved
    // `brushGrain` of 0 is Hard Ink's deliberate choice and `||` would replace
    // it with whatever default this line named. Settings saved before these
    // fields existed carry none of them, and those defaults are the state
    // block's.
    S.brushGrain = saved.brushGrain ?? 0;
    S.brushMaterial = saved.brushMaterial ?? null;
    S.brushCurves = (saved.brushCurves ?? []).map(r => Object.assign({}, r));
    S.brushAirbrush = saved.brushAirbrush ?? false;
    S.brushAliased = saved.brushAliased ?? false;
    S.brushPixelPerfect = saved.brushPixelPerfect ?? false;
    // CT10 Paint Mixer. Off for settings saved before it existed.
    S.brushMixOn = saved.brushMixOn ?? false;
    S.brushMix = saved.brushMix ?? 0.5;
    // Sync falloff button UI
    document.querySelectorAll("[data-falloff]").forEach(b => {
        b.classList.toggle("active", b.dataset.falloff === S.brushFalloff);
    });
    if (tool === "liquify") {
        S.liquifySpacing = saved.liquifySpacing ?? 0.2;
        S.liquifyMode = saved.liquifyMode ?? "move";
        document.querySelectorAll("[data-liqmode]").forEach(b => {
            b.classList.toggle("active", b.dataset.liqmode === S.liquifyMode);
        });
    }
}

function setTool(t) {
    const maskTargetChanged = (S.tool === "mask") !== (t === "mask") || (t === "mask" && S.regionMode);
    if (S.drawing) C.abortStroke();
    // BE12. A tool switch mid-stroke is one of the five exits the brief
    // names. Harmless when nothing is running.
    if (C.stopAirbrush) C.stopAirbrush();
    // Auto-commit active transform when switching away
    if (S.transform.active && t !== "transform") {
        _commitTransform(); _redraw();
    }

    // Save current tool's brush settings before switching
    if (_prevTool) _saveToolSettings(_prevTool);

    if (t === "mask" && S.tool !== "mask") S._maskReturnTool = S.tool || "brush";
    S.tool = t;
    S.editingMask = t === "mask";
    if (S.editingMask) S.regionMode = false;

    // Restore this tool's saved settings (if any)
    _restoreToolSettings(t);
    _prevTool = t;
    document.querySelectorAll("#toolstrip .tool-btn").forEach(b => {
        const bt = b.dataset.tool;
        const isLasso = bt === "lasso" && (t === "lasso" || t === "polylasso" || t === "maglasso");
        b.classList.toggle("active", bt === t || isLasso);
        b.setAttribute("aria-pressed", String(bt === t || isLasso));
    });

    // Per-tool context bar visibility
    const show = {
        // Flow is on NEITHER: the owner scrapped it at the first V2 sign-off
        // (2026-09-29), "Opacity is the only strength setting". CT3 had put it
        // on both brush and eraser.
        // SR2-2. Density on the bar for the brush (owner, V2 sign-off round 2).
        brush:     ["size","opacity","hardness","density","smoothing","pixel-opts","mix-opts","sym-opts","pressure-opts"],
        eraser:    ["size","opacity","hardness","smoothing","pixel-opts","pressure-opts"],
        mask:      ["mask-target","mask-operation","size","smoothing","mask-overlay","mask-clear","mask-selection"],
        smudge:    ["size","strength","sym-opts"],
        blur:      ["size","strength","blur-opts"],
        pixelate:  ["size","strength"],
        dodge:     ["size","strength","db-opts"],
        liquify:   ["size","strength","liquify-opts"],
        clone:     ["size","opacity","hardness","clone-opts"],
        fill:      ["opacity","fill-opts"],
        gradient:  ["opacity","grad-opts"],
        shape:     ["size","opacity","shape-opts"],
        eyedropper:["eye-opts"],
        select:    [], ellipse:[], lasso:["lasso-opts"], polylasso:["lasso-opts"], maglasso:["lasso-opts"], wand:["strength"],
        transform: ["transform-opts"], crop:["crop-opts"], text:[]
    };
    const visible = new Set(show[t] || ["size","opacity"]);
    // CT3. Mask mode drops Opacity, Flow and Hardness, because in mask mode
    // they reach NOTHING and always have.
    //
    // `stampWet` forces the tip round, the hardness to 1 and the per-stamp
    // alpha to 1 whenever `S.editingMask` is on, and `commitStroke` composites
    // a mask at `globalAlpha = 1`. Below that, `exportMask` is the decider:
    //
    //     for (...) if (d[i + 3] > 0) { od[i] = od[i+1] = od[i+2] = od[i+3] = 255; }
    //
    // ANY painted pixel at ANY alpha becomes pure white. So a mask painted at
    // 40% opacity and one painted at 100% leave the engine byte-identical, and
    // a feathered edge arrives hard. Studio is at least CONSISTENT about it --
    // what the canvas shows is what the engine receives -- but three controls
    // sat on the bar offering choices that could not survive the export.
    //
    // Removed rather than implemented, deliberately and for tonight only. Soft
    // masks are a real feature and the route to them is known: `exportMask`
    // would write the alpha into the RGB channels instead of a flat 255, which
    // keeps Neo's `create_binary_mask` on its `convert("L")` branch (the
    // 128-threshold only fires for RGBA with non-uniform alpha) so the grey
    // survives. What that also touches is `_clip_to_mask`, which is on a
    // live-proven inpaint path and currently treats the mask as binary. That
    // is a scoped change with its own evidence, not a footnote to this one.
    //
    // M1 KEEPS THAT FOR THE INPAINT MASK ONLY. A named mask may be soft --
    // its brush takes Opacity and Hardness (owner, 2026-10-15, spec Q6) --
    // because when it is sent (M3: the selected mask inpaints) it is cut to
    // hard at 40 % first, or, with Soft Inpainting on, sent as its grey
    // (S1), which is the soft-mask route described above, now built.
    if (S.editingMask && C.paintingInpaintMask()) {
        visible.delete("opacity");
        visible.delete("hardness");
    } else if (S.editingMask) {
        visible.add("opacity");
        visible.add("hardness");
    }
    _syncMaskTargetLabel();
    document.querySelectorAll("#contextBar .ctx-item").forEach(el => {
        const ctx = el.dataset.ctx;
        el.style.display = visible.has(ctx) ? "" : "none";
    });

    // Show/hide brush presets (only for brush/eraser)
    const presets = document.getElementById("brushPresets");
    if (presets) presets.style.display = (t === "brush" || t === "eraser") ? "" : "none";

    if (t === "mask") {
        const dynamics = document.getElementById("dynamicsPanel");
        if (dynamics) dynamics.style.display = "none";
    }
    _updateMaskToggleUI();

    // Cursor style
    if (S.canvas) {
        const customCursorTools = ["mask", "brush", "eraser", "smudge", "blur", "dodge", "clone", "liquify", "pixelate"];
        if (customCursorTools.includes(t)) S.canvas.style.cursor = "none";
        else if (["eyedropper", "fill", "gradient", "select", "ellipse", "lasso", "polylasso", "maglasso", "wand", "crop"].includes(t)) S.canvas.style.cursor = "crosshair";
        else S.canvas.style.cursor = "default";
    }

    // Sync lasso subtool buttons
    document.querySelectorAll("[data-lassotype]").forEach(b => {
        b.classList.toggle("active", b.dataset.lassotype === t);
    });

    // Sync context bar to show this tool's restored settings
    _syncCtxBar();
    for (const [id, on] of [["pressureBtn", S.pressureSensitivity], ["pressureSizeBtn", S.pressureAffects === "size" || S.pressureAffects === "both"], ["pressureOpacityBtn", S.pressureAffects === "opacity" || S.pressureAffects === "both"]]) {
        const button = document.getElementById(id);
        if (button) { button.classList.toggle("active", !!on); if (id !== "pressureBtn") button.style.display = S.pressureSensitivity ? "" : "none"; }
    }
    _syncDynamicsPanel();
    if (maskTargetChanged) { renderLayerPanel(); renderRegionPanel(); }
    const tips = ["round", "flat", "scatter", "marker", "custom"];
    document.querySelectorAll("#brushPresets .brush-preset-btn:not(#dynamicsToggle)").forEach((b, i) => b.classList.toggle("active", tips[i] === S.brushPreset));
}

// The Mask tool bar's first item: which mask the brush paints. Built from
// text nodes: a mask's name is the owner's (or a prompt word).
function _syncMaskTargetLabel() {
    const el = document.querySelector('#contextBar [data-ctx="mask-target"]');
    if (!el) return;
    const named = !C.paintingInpaintMask() && S.editingMask;
    const strong = document.createElement("strong");
    strong.textContent = named ? C.maskTargetEntry().name : "Inpaint Mask";
    el.replaceChildren(strong, document.createTextNode(named ? " · Named mask" : " · Generation mask"));
}

// Q retains its remappable action identity; the target is now a real tool.
function toggleMaskMode() {
    setTool(S.tool === "mask" ? (S._maskReturnTool || "brush") : "mask");
    _redraw();
}
let _maskStatusVersion = -1, _maskStatusCanvas = null, _maskHasCoverage = false;
function _updateMaskToggleUI() {
    const version = C.getCompositeVersion();
    if (_maskStatusVersion !== version || _maskStatusCanvas !== S.mask.canvas) {
        _maskHasCoverage = C.hasGenerationMask();
        _maskStatusVersion = version; _maskStatusCanvas = S.mask.canvas;
    }
    const status = document.getElementById("generationMaskStatus");
    // M3: the selected named mask is what the next inpaint sends.
    const source = C.inpaintSourceEntry();
    if (status && source !== S.mask) {
        status.textContent = _i18n("mask.status.inpaintingWith", "Inpainting with “{name}” (cut at 40%)", { name: source.name })
            + (S._userMaskMode ? "" : _i18n("mask.status.inactive", " · inactive"));
    } else if (status) status.textContent = _maskHasCoverage
        ? (S._userMaskMode ? _i18n("mask.status.ready", "Generation mask: ready") : _i18n("mask.status.savedInactive", "Generation mask: saved, inactive")) + (S.mask.visible ? "" : _i18n("mask.status.overlayHidden", " · overlay hidden"))
        : _i18n("ui.mask.statusEmpty", "Generation mask: empty");
    document.querySelectorAll("[data-mask-operation]").forEach(b => {
        const selected = b.dataset.maskOperation === S.maskOperation;
        b.classList.toggle("active", selected); b.setAttribute("aria-pressed", String(selected));
    });
    const overlay = document.getElementById("maskOverlayToggle");
    if (overlay) overlay.checked = !!C.shownMask().visible;
    const named = S.editingMask && !C.paintingInpaintMask();
    for (const id of ["maskClearBtn", "clearMaskBtn"]) {
        const button = document.getElementById(id);
        if (button) button.disabled = (id === "maskClearBtn" && named) ? false : !_maskHasCoverage;
    }
    const selection = document.getElementById("maskSelectionStatus");
    if (selection) selection.textContent = named
        ? (S.selection.active ? "Selection limits coverage" : "Soft brush · sent cut at 40%")
        : (S.selection.active ? "Selection limits coverage; export is binary" : "Hard round · pressure off");
    for (const id of ["inpaintBar", "softInpaintSection"]) {
        const bar = document.getElementById(id);
        if (bar) bar.style.display = S.tool === "mask" || S._userMaskMode ? "" : "none";
    }
}

// ========================================================================
// CURSOR RENDERING
// ========================================================================
function drawCursor() {
    const pos = C.cursorPos;
    if ((pos.x === -1 && pos.y === -1) || S.tool === "eyedropper" || S.tool === "fill" ||
        S.tool === "select" || S.tool === "wand" || S.tool === "transform" ||
        S.tool === "crop" || S.tool === "gradient" || S.tool === "shape" ||
        S.tool === "text" || S.tool === "ellipse" || S.tool === "lasso" ||
        S.tool === "polylasso" || S.tool === "maglasso" || S.studioMode === "img2img") return;
    const c = S.ctx, z = S.zoom;
    C.applyDisplayTransform(c);
    const pr = C.brushPx() / 2;
    const lw = 2 / z.scale, lwThin = 1 / z.scale;
    c.save();

    const preset = (S.tool === "brush" || S.tool === "eraser") ? S.brushPreset : "round";
    switch (preset) {
        case "flat": {
            // BE16. ASK THE ENGINE, rather than read the raw global.
            //
            // `C.strokeAngle || 0` is the same stale module global the opening
            // dab used to read: between strokes it holds the previous stroke's
            // heading, so the flat cursor previewed the last thing the owner
            // drew. It also ignored the owner's Angle entirely, which made
            // Calligraphy -- a nib deliberately held at 45 with Follow stroke
            // OFF -- the preset the cursor was furthest wrong about.
            //
            // `dabRotation()` is what `stampWet` itself would use: the heading
            // when one is known, zero when none is, plus the owner's Angle.
            const ang = C.dabRotation ? C.dabRotation() : 0;
            c.translate(pos.x, pos.y); c.rotate(ang);
            c.strokeStyle = "rgba(0,0,0,0.85)"; c.lineWidth = lw; c.setLineDash([]);
            c.beginPath(); c.ellipse(0, 0, Math.max(1 / z.scale, pr), Math.max(1 / z.scale, pr * 0.3), 0, 0, Math.PI * 2); c.stroke();
            c.strokeStyle = "rgba(210,210,210,0.7)"; c.lineWidth = lwThin; c.setLineDash([3 / z.scale, 3 / z.scale]);
            c.beginPath(); c.ellipse(0, 0, Math.max(1 / z.scale, pr), Math.max(1 / z.scale, pr * 0.3), 0, 0, Math.PI * 2); c.stroke();
            c.rotate(-ang); c.translate(-pos.x, -pos.y);
            break;
        }
        case "marker": {
            // BE16. THE LAST HARDCODED 0.4 RADIANS.
            //
            // CT3 removed this number from the stamp and said why: "with
            // Follow stroke off, every flat and marker stamp was rotated by a
            // hardcoded 0.4 radians, about 23 degrees, that nothing explained
            // and nothing could change." It survived here, so the marker
            // cursor has been previewing 23 degrees that the dab never used.
            const ang = C.dabRotation ? C.dabRotation() : 0;
            const rw = pr * 0.8 * 2, rh = pr * 0.35 * 2;
            c.translate(pos.x, pos.y); c.rotate(ang);
            c.strokeStyle = "rgba(0,0,0,0.85)"; c.lineWidth = lw; c.setLineDash([]);
            c.strokeRect(-rw / 2, -rh / 2, rw, rh);
            c.strokeStyle = "rgba(210,210,210,0.7)"; c.lineWidth = lwThin; c.setLineDash([3 / z.scale, 3 / z.scale]);
            c.strokeRect(-rw / 2, -rh / 2, rw, rh);
            c.rotate(-ang); c.translate(-pos.x, -pos.y);
            break;
        }
        case "scatter": {
            c.strokeStyle = "rgba(0,0,0,0.85)"; c.lineWidth = lw; c.setLineDash([2 / z.scale, 3 / z.scale]);
            c.beginPath(); c.arc(pos.x, pos.y, Math.max(1 / z.scale, pr), 0, Math.PI * 2); c.stroke();
            c.strokeStyle = "rgba(210,210,210,0.7)"; c.lineWidth = lwThin; c.setLineDash([3 / z.scale, 2 / z.scale]);
            c.beginPath(); c.arc(pos.x, pos.y, Math.max(1 / z.scale, pr), 0, Math.PI * 2); c.stroke();
            c.setLineDash([]); c.fillStyle = "rgba(180,180,180,0.4)";
            c.beginPath(); c.arc(pos.x, pos.y, Math.max(1 / z.scale, pr * 0.15), 0, Math.PI * 2); c.fill();
            break;
        }
        default: {
            c.strokeStyle = "rgba(0,0,0,0.85)"; c.lineWidth = lw; c.setLineDash([]);
            c.beginPath(); c.arc(pos.x, pos.y, Math.max(1 / z.scale, pr), 0, Math.PI * 2); c.stroke();
            c.strokeStyle = "rgba(210,210,210,0.7)"; c.lineWidth = lwThin; c.setLineDash([3 / z.scale, 3 / z.scale]);
            c.beginPath(); c.arc(pos.x, pos.y, Math.max(1 / z.scale, pr), 0, Math.PI * 2); c.stroke();
        }
    }
    // Mask mode indicator — red tint fill inside cursor
    if (S.tool === "mask") {
        c.fillStyle = "rgba(255,40,40,0.18)";
        c.beginPath(); c.arc(pos.x, pos.y, Math.max(1 / z.scale, pr), 0, Math.PI * 2); c.fill();
    }
    // Crosshair — red when mask mode active
    c.setLineDash([]);
    c.strokeStyle = S.tool === "mask" ? "rgba(255,40,40,0.9)" : "rgba(0,0,0,0.8)";
    c.lineWidth = 1.5 / z.scale;
    const ch = 4 / z.scale;
    c.beginPath(); c.moveTo(pos.x - ch, pos.y); c.lineTo(pos.x + ch, pos.y); c.stroke();
    c.beginPath(); c.moveTo(pos.x, pos.y - ch); c.lineTo(pos.x, pos.y + ch); c.stroke();
    if (S.tool === "mask") {
        // A non-color operation cue follows the same document transform.
        c.font = (14 / z.scale) + "px sans-serif"; c.textAlign = "left";
        c.lineWidth = 3 / z.scale; c.strokeStyle = "white"; c.fillStyle = "black";
        const cue = S.maskOperation === "subtract" ? "−" : "+";
        c.strokeText(cue, pos.x + pr + 3 / z.scale, pos.y);
        c.fillText(cue, pos.x + pr + 3 / z.scale, pos.y);
    }
    // Clone stamp source indicator
    if (S.tool === "clone" && S._cloneSource) {
        let sx, sy;
        if (S._cloneOffset) {
            // Show live sampling position relative to cursor
            sx = pos.x + S._cloneOffset.dx;
            sy = pos.y + S._cloneOffset.dy;
        } else {
            // Show alt-clicked source point (before first stroke)
            sx = S._cloneSource.x;
            sy = S._cloneSource.y;
        }
        const sch = 6 / z.scale, slw = 1.5 / z.scale;
        // Outer black for contrast
        c.strokeStyle = "rgba(0,0,0,0.7)"; c.lineWidth = slw + 1 / z.scale;
        c.beginPath(); c.moveTo(sx - sch, sy); c.lineTo(sx + sch, sy); c.stroke();
        c.beginPath(); c.moveTo(sx, sy - sch); c.lineTo(sx, sy + sch); c.stroke();
        // Inner cyan
        c.strokeStyle = "rgba(0,220,255,0.9)"; c.lineWidth = slw;
        c.beginPath(); c.moveTo(sx - sch, sy); c.lineTo(sx + sch, sy); c.stroke();
        c.beginPath(); c.moveTo(sx, sy - sch); c.lineTo(sx, sy + sch); c.stroke();
        // Source circle
        c.strokeStyle = "rgba(0,220,255,0.5)"; c.lineWidth = 1 / z.scale;
        c.setLineDash([3 / z.scale, 3 / z.scale]);
        c.beginPath(); c.arc(sx, sy, Math.max(1 / z.scale, pr), 0, Math.PI * 2); c.stroke();
        c.setLineDash([]);
    }
    c.restore();
    c.setTransform(1, 0, 0, 1, 0, 0);
}

// ========================================================================
// MARCHING ANTS
// ========================================================================
function drawMarchingAnts(c) {
    if (!S.selection.active || !S.selection.mask) return;
    c.save();
    const z = S.zoom;
    C.applyDisplayTransform(c);
    const lw = 1 / z.scale, dash = 6 / z.scale;

    if (S.selection._isLasso && S.selection._contour) {
        const pts = S.selection._contour;
        c.lineWidth = lw; c.setLineDash([dash, dash]);
        c.strokeStyle = "#000"; c.lineDashOffset = -S.selection.marchOffset;
        c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
        c.closePath(); c.stroke();
        c.strokeStyle = "#fff"; c.lineDashOffset = -S.selection.marchOffset + dash;
        c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
        c.closePath(); c.stroke();
    } else if (S.selection._isEllipse && S.selection.rect) {
        const r = S.selection.rect;
        const ecx = r.x + r.w / 2, ecy = r.y + r.h / 2;
        c.lineWidth = lw; c.setLineDash([dash, dash]);
        c.strokeStyle = "#000"; c.lineDashOffset = -S.selection.marchOffset;
        c.beginPath(); c.ellipse(ecx, ecy, Math.max(1, r.w / 2), Math.max(1, r.h / 2), 0, 0, Math.PI * 2); c.stroke();
        c.strokeStyle = "#fff"; c.lineDashOffset = -S.selection.marchOffset + dash;
        c.beginPath(); c.ellipse(ecx, ecy, Math.max(1, r.w / 2), Math.max(1, r.h / 2), 0, 0, Math.PI * 2); c.stroke();
    } else if (S.selection._isMaskBased) {
        // Edge-based marching ants for mask selections
        // Cache edge pixel positions — only recompute when mask changes
        const w = S.W, h = S.H, mask = S.selection.mask;
        if (!S.selection._edgeCache || S.selection._edgeCacheMask !== mask || S.selection._edgeCacheLen !== mask.length) {
            // CT4: a soft selection's ants run where it is half selected,
            // as Photoshop draws them; a selection nowhere half selected
            // shows its outer edge instead of nothing.
            const trace = (cut) => {
                const edges = [];
                for (let py = 0; py < h; py++) {
                    for (let px = 0; px < w; px++) {
                        const idx = py * w + px;
                        if (mask[idx] < cut) continue;
                        if (px === 0 || px === w - 1 || py === 0 || py === h - 1 ||
                            mask[idx - 1] < cut || mask[idx + 1] < cut ||
                            mask[idx - w] < cut || mask[idx + w] < cut) {
                            edges.push(px, py);
                        }
                    }
                }
                return edges;
            };
            let edges = trace(128);
            if (!edges.length) edges = trace(1);
            S.selection._edgeCache = edges;
            S.selection._edgeCacheMask = mask;
            S.selection._edgeCacheLen = mask.length;
        }
        const edges = S.selection._edgeCache;
        const edgeCanvas = C.getTempCanvas("marchingAnts", w, h);
        const ectx = edgeCanvas.getContext("2d", { colorSpace: "srgb" });
        const eimg = ectx.createImageData(w, h);
        const ed = eimg.data;
        const phase = Math.floor(S.selection.marchOffset) % 8;
        for (let i = 0; i < edges.length; i += 2) {
            const px = edges[i], py = edges[i + 1];
            const j = (py * w + px) * 4;
            const stripe = ((px + py + phase) % 8) < 4;
            ed[j] = stripe ? 255 : 0; ed[j + 1] = stripe ? 255 : 0;
            ed[j + 2] = stripe ? 255 : 0; ed[j + 3] = 220;
        }
        ectx.putImageData(eimg, 0, 0);
        c.globalAlpha = 1; c.drawImage(edgeCanvas, 0, 0);
    } else if (S.selection.rect) {
        const r = S.selection.rect;
        c.strokeStyle = "#000"; c.lineWidth = lw; c.setLineDash([dash, dash]);
        c.lineDashOffset = -S.selection.marchOffset; c.strokeRect(r.x, r.y, r.w, r.h);
        c.strokeStyle = "#fff"; c.lineDashOffset = -S.selection.marchOffset + dash;
        c.strokeRect(r.x, r.y, r.w, r.h);
    }
    c.restore();
    c.setTransform(1, 0, 0, 1, 0, 0);
}

function startMarchingAnts() {
    stopMarchingAnts();
    function march() {
        S.selection.marchOffset = (S.selection.marchOffset + 0.5) % 24;
        _redraw();
        S.selection.animId = requestAnimationFrame(march);
    }
    S.selection.animId = requestAnimationFrame(march);
}

function stopMarchingAnts() {
    if (S.selection.animId) { cancelAnimationFrame(S.selection.animId); S.selection.animId = null; }
}

// ========================================================================
// TRANSFORM HANDLES
// ========================================================================
function drawTransformHandles(c) {
    const b = S.transform.bounds;
    if (!b) return;
    const z = S.zoom;
    const hs = C.HANDLE_SIZE / z.scale;

    // ── Perspective mode: grid-based rendering ──
    if (S.transform.perspective && S.transform.grid) {
        C.applyDisplayTransform(c);
        const grid = S.transform.grid;
        const srcRect = { x: 0, y: 0, w: S.transform.canvas.width, h: S.transform.canvas.height };
        const opacity = S.layers[S.transform.layerIdx]?.opacity ?? 1;
        C.gridRender(c, S.transform.canvas, srcRect, grid, 3, opacity);
        C.gridDrawWireframe(c, grid, 0, "#4af", 1.5 / z.scale);
        // Corner handles
        c.fillStyle = "#fff"; c.strokeStyle = "#4af"; c.lineWidth = 1 / z.scale;
        for (let i = 0; i < grid.length; i++) {
            for (let j = 0; j < grid[i].length; j++) {
                const pt = grid[i][j];
                c.fillRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
                c.strokeRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
            }
        }
        c.setTransform(1, 0, 0, 1, 0, 0);
        return;
    }

    // ── Warp mode: MLS deformation ──
    if (S.transform.warp && S.transform.warpGrid && S.transform.warpOrigGrid) {
        C.applyDisplayTransform(c);
        const srcRect = { x: 0, y: 0, w: S.transform.canvas.width, h: S.transform.canvas.height };
        const opacity = S.layers[S.transform.layerIdx]?.opacity ?? 1;
        const evalGrid = C.mlsEvalGrid(
            S.transform.warpOrigGrid, S.transform.warpGrid,
            b, 12, S.transform.warpMode || "rigid"
        );
        C.gridRender(c, S.transform.canvas, srcRect, evalGrid, 1, opacity);
        // Wireframe of eval grid (subtle)
        C.gridDrawWireframe(c, evalGrid, 0, "rgba(68,170,255,0.25)", 0.5 / z.scale);
        // Control grid wireframe (brighter)
        C.gridDrawWireframe(c, S.transform.warpGrid, 0, "#4af", 1.5 / z.scale);
        // Control point handles
        c.fillStyle = "#fff"; c.strokeStyle = "#4af"; c.lineWidth = 1 / z.scale;
        for (const row of S.transform.warpGrid) {
            for (const pt of row) {
                c.beginPath(); c.arc(pt.x, pt.y, hs * 0.6, 0, Math.PI * 2);
                c.fill(); c.stroke();
            }
        }
        c.setTransform(1, 0, 0, 1, 0, 0);
        return;
    }

    // ── Affine mode ──
    C.applyDisplayTransform(c);
    const rot = S.transform.rotation || 0;
    const fh = S.transform.flipH, fv = S.transform.flipV;
    const skX = S.transform.skewX || 0, skY = S.transform.skewY || 0;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;

    if (S.transform.canvas) {
        c.save(); c.translate(cx, cy); c.rotate(rot);
        c.transform(1, skY, skX, 1, 0, 0);
        c.scale(fh ? -1 : 1, fv ? -1 : 1);
        c.globalAlpha = S.layers[S.transform.layerIdx]?.opacity ?? 1;
        c.drawImage(S.transform.canvas, -b.w / 2, -b.h / 2, b.w, b.h);
        c.restore();
    }
    c.save(); c.translate(cx, cy); c.rotate(rot);
    c.transform(1, skY, skX, 1, 0, 0);
    c.strokeStyle = "#4af"; c.lineWidth = 1.5 / z.scale; c.setLineDash([]);
    c.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    const corners = [[-b.w / 2, -b.h / 2], [b.w / 2, -b.h / 2], [-b.w / 2, b.h / 2], [b.w / 2, b.h / 2]];
    const edges = [[0, -b.h / 2], [0, b.h / 2], [-b.w / 2, 0], [b.w / 2, 0]];
    c.fillStyle = "#fff"; c.strokeStyle = "#4af"; c.lineWidth = 1 / z.scale;
    for (const [hx, hy] of corners) { c.fillRect(hx - hs / 2, hy - hs / 2, hs, hs); c.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs); }
    const ehs = hs * 0.7;
    if (S.transform.skewMode) {
        // Diamond-shaped edge handles indicate skew mode
        c.fillStyle = "#afe";
        for (const [hx, hy] of edges) {
            c.save(); c.translate(hx, hy); c.rotate(Math.PI / 4);
            c.fillRect(-ehs / 2, -ehs / 2, ehs, ehs);
            c.strokeRect(-ehs / 2, -ehs / 2, ehs, ehs);
            c.restore();
        }
    } else {
        c.fillStyle = "#ddf";
        for (const [hx, hy] of edges) { c.fillRect(hx - ehs / 2, hy - ehs / 2, ehs, ehs); c.strokeRect(hx - ehs / 2, hy - ehs / 2, ehs, ehs); }
    }
    // Rotation handle
    const rhY = -b.h / 2 - 25 / z.scale;
    c.beginPath(); c.moveTo(0, -b.h / 2); c.lineTo(0, rhY); c.stroke();
    c.beginPath(); c.arc(0, rhY, hs * 0.8, 0, Math.PI * 2);
    c.fillStyle = "#4af"; c.fill(); c.strokeStyle = "#fff"; c.stroke();
    c.restore();
    c.setTransform(1, 0, 0, 1, 0, 0);
}

// ========================================================================
// COMPOSITE + OVERLAY (wraps core composite with UI overlays)
// ========================================================================
// DV2. The canvas toolbar says when Develop is changing the picture. Its
// settings belong to the document and reach the screen, Generate and Live,
// and nothing outside the Develop tab said so: a slider left on read as a
// broken brush (owner, 2026-10-21). Click opens Develop.
function _updateDevelopBadge() {
    const badge = document.getElementById("developOnBadge");
    if (!badge) return;
    if (!badge.dataset.bound) {
        badge.dataset.bound = "1";
        badge.addEventListener("click", () => document.querySelector('button[data-module="develop"]')?.click());
    }
    const p = S.developParams;
    const SD = window.StudioDevelop;
    const on = !!(p && p.enabled && !(SD && typeof SD._isIdentity === "function" && SD._isIdentity(p)));
    if (badge.hidden === on) badge.hidden = !on;
}

function _redraw() {
    C.composite();
    _updateMaskToggleUI();
    _updateDevelopBadge();
    const c = S.ctx;
    if (!c) return;
    _refreshCtxBarIfDocumentResized();

    // Grid overlay — drawn in document space on top of composited layers
    if (S.showGrid) {
        const z = S.zoom;
        C.applyDisplayTransform(c);
        c.save();
        c.strokeStyle = "rgba(255,255,255,0.07)";
        c.lineWidth = 1 / z.scale;
        const step = 32;
        c.beginPath();
        for (let x = 0; x <= S.W; x += step) { c.moveTo(x, 0); c.lineTo(x, S.H); }
        for (let y = 0; y <= S.H; y += step) { c.moveTo(0, y); c.lineTo(S.W, y); }
        c.stroke();
        c.restore();
        c.setTransform(1, 0, 0, 1, 0, 0);
    }

    // Draw overlays in zoom space
    if (S.selection.active && S.selection.mask) drawMarchingAnts(c);
    // CT10 Patch: what the brush has marked so far, tinted.
    if (S._patchMask && S._patchOverlay) {
        C.applyDisplayTransform(c);
        c.drawImage(S._patchOverlay, 0, 0);
        c.setTransform(1, 0, 0, 1, 0, 0);
    }
    if (S.transform.active) { drawTransformHandles(c); _syncTransformInputs(); }
    // Selection drag preview
    if (S.selection.dragging && (S.tool === "select" || S.tool === "ellipse") && S.selection.draft) {
        const z = S.zoom, r = S.selection.draft;
        C.applyDisplayTransform(c);
        c.save();
        c.strokeStyle = "rgba(100,180,255,0.6)"; c.lineWidth = 1 / z.scale;
        c.setLineDash([4 / z.scale, 4 / z.scale]);
        if (S.tool === "ellipse") {
            const ecx = r.x + r.w / 2, ecy = r.y + r.h / 2;
            const erx = Math.max(1, Math.abs(r.w) / 2), ery = Math.max(1, Math.abs(r.h) / 2);
            c.beginPath(); c.ellipse(ecx, ecy, erx, ery, 0, 0, Math.PI * 2);
            c.stroke();
            c.fillStyle = "rgba(100,180,255,0.08)"; c.fill();
        } else {
            c.strokeRect(r.x, r.y, r.w, r.h);
            c.fillStyle = "rgba(100,180,255,0.08)"; c.fillRect(r.x, r.y, r.w, r.h);
        }
        c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
    }
    // Poly lasso in-progress
    if (S._polyPoints && S._polyPoints.length > 0) {
        const z = S.zoom;
        C.applyDisplayTransform(c);
        c.save(); c.strokeStyle = "#fff"; c.lineWidth = 1 / z.scale; c.setLineDash([3 / z.scale, 3 / z.scale]);
        c.beginPath(); c.moveTo(S._polyPoints[0].x, S._polyPoints[0].y);
        for (let i = 1; i < S._polyPoints.length; i++) c.lineTo(S._polyPoints[i].x, S._polyPoints[i].y);
        c.stroke();
        // Draw dots at vertices
        c.fillStyle = "#4af";
        for (const p of S._polyPoints) { c.beginPath(); c.arc(p.x, p.y, 3 / z.scale, 0, Math.PI * 2); c.fill(); }
        c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
    }
    // Freehand lasso in-progress
    if (S.tool === "lasso" && S.selection.dragging && S.selection.lassoPoints && S.selection.lassoPoints.length > 1) {
        const z = S.zoom, pts = S.selection.lassoPoints;
        C.applyDisplayTransform(c);
        c.save(); c.strokeStyle = "rgba(100,180,255,0.6)"; c.lineWidth = 1 / z.scale; c.setLineDash([4 / z.scale, 4 / z.scale]);
        c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
        c.stroke();
        c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
    }
    // Magnetic lasso in-progress
    if (S._magAnchors && S._magAnchors.length > 0) {
        const z = S.zoom;
        C.applyDisplayTransform(c);
        c.save();
        // Draw committed paths (solid)
        c.strokeStyle = "#4af"; c.lineWidth = 1.5 / z.scale; c.setLineDash([]);
        for (const path of (S._magPaths || [])) {
            if (path.length < 2) continue;
            c.beginPath(); c.moveTo(path[0].x, path[0].y);
            for (let i = 1; i < path.length; i++) c.lineTo(path[i].x, path[i].y);
            c.stroke();
        }
        // Draw live preview path (dashed)
        if (S._magLivePath && S._magLivePath.length > 1) {
            c.strokeStyle = "rgba(100,200,255,0.6)"; c.setLineDash([3 / z.scale, 3 / z.scale]);
            c.beginPath(); c.moveTo(S._magLivePath[0].x, S._magLivePath[0].y);
            for (let i = 1; i < S._magLivePath.length; i++) c.lineTo(S._magLivePath[i].x, S._magLivePath[i].y);
            c.stroke();
        }
        // Draw anchor dots
        c.fillStyle = "#4af"; c.setLineDash([]);
        for (const a of S._magAnchors) { c.beginPath(); c.arc(a.x, a.y, 3.5 / z.scale, 0, Math.PI * 2); c.fill(); }
        // Close indicator — highlight first anchor if cursor near it
        if (S._magAnchors.length > 2 && C.cursorPos) {
            const first = S._magAnchors[0], cp = C.cursorPos;
            if (Math.hypot(cp.x - first.x, cp.y - first.y) < 12) {
                c.strokeStyle = "#fff"; c.lineWidth = 2 / z.scale;
                c.beginPath(); c.arc(first.x, first.y, 5 / z.scale, 0, Math.PI * 2); c.stroke();
            }
        }
        c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
    }
    drawCursor();

    // Restore zoom transform + safe composite state so Firefox's WebRender
    // compositor doesn't re-rasterize at identity (1:1) during layer transactions
    const _z = S.zoom;
    C.applyDisplayTransform(c);
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";

    // After-redraw hooks. Modules (Develop's before/after split overlay,
    // future overlays) can register a callback here to run after every
    // local redraw — replacing window.StudioUI.redraw doesn't catch the
    // direct internal calls in this file.
    if (_afterRedrawCbs.length) {
        for (let i = 0; i < _afterRedrawCbs.length; i++) {
            try { _afterRedrawCbs[i](); } catch (e) { console.error("[StudioUI] afterRedraw cb:", e); }
        }
    }
}

const _afterRedrawCbs = [];
function _onAfterRedraw(fn) {
    if (typeof fn !== "function") return;
    if (_afterRedrawCbs.indexOf(fn) === -1) _afterRedrawCbs.push(fn);
}
function _offAfterRedraw(fn) {
    const i = _afterRedrawCbs.indexOf(fn);
    if (i !== -1) _afterRedrawCbs.splice(i, 1);
}

// Override core's composite to add overlays
const _origComposite = C.composite;
// We don't override — we call _redraw which calls C.composite + overlays

// ========================================================================
// POINTER EVENT HANDLING
// ========================================================================
// CT2. One normalization point, `canvas-input.js`, rather than each caller
// reading a PointerEvent for itself.
//
// The returned sample is a SUPERSET of what this used to return -- it still
// carries `x`, `y` and `pressure` and they still hold the same values -- so
// every existing caller is unchanged. What it also carries now is
// `pressureAvailable`, `pointerType`, tilt and the CSS coordinates, none of
// which any code path could see before.
//
// `|| 0.5` used to be the whole pressure pipeline, and it was right for a
// mouse by accident: a mouse reports 0.5 held and 0 released, so both landed
// on 0.5. It was wrong for a pen barely touching the tablet, which reports a
// real 0.0 and got 0.5 as well. `resolvePressure` keeps the mouse answer
// byte-identical -- CT2 lands "without changing rendered output" -- and stops
// conflating the two cases.
//
// A degraded fallback is kept for a host that somehow loads without the seam:
// no brush is better than a brush that throws.
// CT2 built `StudioInput.capture` to wrap this and then left twenty call sites
// calling the raw DOM method anyway. That is not cosmetic:
//
//     cv.setPointerCapture(7)
//     NotFoundError: No active pointer with the given id is found.
//
// throws, and the stroke's pointerdown handler is
//
//     C.saveUndo(); C.noteStrokeUndo();
//     S.drawing = true; cv.setPointerCapture(e.pointerId);
//     ... beginStroke ...
//
// so a refused capture aborted the handler BEFORE `beginStroke` and left an
// undo entry, `S.drawing = true` and no stroke -- a brush that silently does
// nothing, which is this program's defining defect. Found by a pen test that
// used a pointer id the browser did not know.
//
// A capture is an optimisation: it keeps events coming while the pointer is
// outside the element. Not getting one is a degraded stroke, never no stroke.
function _capture(element, pointerId) {
    S.stroke.pointerId = pointerId;
    const I = window.StudioInput;
    if (I) return I.capture(element, pointerId);
    try { element.setPointerCapture(pointerId); return true; }
    catch (e) { return false; }
}

function pos(e) {
    const I = window.StudioInput;
    if (!I) {
        const p = C.screenToDoc(e.clientX, e.clientY);
        p.pressure = e.pressure || 0.5;
        p.pressureAvailable = false;
        return p;
    }
    return I.normalize(e, C.screenToDoc, null);
}

/** Every physical sample this move event stands for, oldest first. */
function posSamples(e) {
    const I = window.StudioInput;
    if (!I) return [pos(e)];
    return I.samplesFrom(e, C.screenToDoc);
}

const _SELECTION_TOOLS = new Set(["select", "ellipse", "lasso", "polylasso", "maglasso", "wand"]);
// CT4: Shift adds, Alt subtracts, Shift+Alt intersects -- Photoshop's keys, and
// the Masks panel's own (`_selectionModeOf`). Shift+Alt used to read as Add.
function getSelModifier(e) {
    if (e.shiftKey && e.altKey) return "intersect";
    if (e.shiftKey) return "add";
    if (e.altKey) return "subtract";
    return "replace";
}

function bindCanvas() {
    const cv = S.canvas;
    if (!cv) return;

    // Prevent default touch actions for stylus
    cv.style.touchAction = "none";

    // === PAN (right-click, middle-click, or Space+drag) ===
    // === ZOOM-DRAG (Krita-style Shift+Space+drag) ===
    let _spaceHeld = false;
    let _zoomDrag = { active: false, startY: 0, startScale: 1, anchorX: 0, anchorY: 0 };
    document.addEventListener("keydown", e => { if (!document.getElementById("app-studio")?.classList.contains("active")) return; if (e.code === "Space" && !["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName) && !e.target.isContentEditable) { _spaceHeld = true; if (S.canvas) S.canvas.style.cursor = e.shiftKey ? "ns-resize" : "grab"; e.preventDefault(); } });
    // keyup is intentionally NOT page-guarded: it must always clear _spaceHeld, or holding Space while switching away from Canvas would leave the pan/zoom gate stuck true. Setting the flag is guarded above; clearing it never is.
    document.addEventListener("keyup", e => { if (e.code === "Space") { _spaceHeld = false; if (S.canvas && !S.zoom.panning && !_zoomDrag.active) setTool(S.tool); } });

    cv.addEventListener("pointerdown", e => {
        // Shift+Space+LeftClick → zoom-drag (Krita-style). Must come before pan check.
        if (e.button === 0 && _spaceHeld && e.shiftKey) {
            _zoomDrag.active = true;
            _zoomDrag.startY = e.clientY;
            _zoomDrag.startScale = S.zoom.scale;
            _zoomDrag.anchorX = e.clientX;
            _zoomDrag.anchorY = e.clientY;
            _capture(cv, e.pointerId);
            if (S.canvas) S.canvas.style.cursor = "ns-resize";
            e.preventDefault();
            return;
        }
        // CT4: Alt+drag pans, except where Alt means something else: Clone
        // (set the source) and the selection tools (Subtract; Shift+Alt
        // Intersect). Before, the pan took every Alt drag and those modes
        // were unreachable -- as in the Extension. Space, middle and right
        // drag still pan everywhere.
        if (e.button === 2 || e.button === 1 || (e.button === 0 && _spaceHeld) ||
            (e.button === 0 && e.altKey && S.tool !== "clone" && !_SELECTION_TOOLS.has(S.tool))) {
            S.zoom.panning = true;
            S.zoom.panStartX = e.clientX; S.zoom.panStartY = e.clientY;
            S.zoom.panOxStart = S.zoom.ox; S.zoom.panOyStart = S.zoom.oy;
            S.zoom._panMoved = false;
            _capture(cv, e.pointerId);
            if (S.canvas) S.canvas.style.cursor = "grabbing";
            e.preventDefault();
        }
    });
    cv.addEventListener("contextmenu", e => e.preventDefault());
    // Prevent browser context menu in Studio canvas — it's a full-screen app.
    // Allow native menu on text inputs (paste/spellcheck), gallery detail
    // images (save/open in new tab), and the gallery detail sidebar so
    // users can right-click → Copy on prompt / metadata text.
    document.addEventListener("contextmenu", e => {
        if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || e.target.isContentEditable) return;
        if (e.target.closest(".gal-detail-img-area")) return;
        if (e.target.closest(".gal-detail-sidebar")) return;
        e.preventDefault();
    });
    cv.addEventListener("pointermove", e => {
        if (_zoomDrag.active) {
            const deltaY = _zoomDrag.startY - e.clientY; // up = zoom in
            const targetScale = Math.min(16, Math.max(0.1, _zoomDrag.startScale * Math.pow(1.005, deltaY)));
            const factor = targetScale / S.zoom.scale;
            if (factor !== 1) { C.zoomAt(_zoomDrag.anchorX, _zoomDrag.anchorY, factor); updateStatus(); _redraw(); }
            return;
        }
        if (S.zoom.panning) {
            const dx = e.clientX - S.zoom.panStartX;
            const dy = e.clientY - S.zoom.panStartY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) S.zoom._panMoved = true;
            // zoom.ox/oy are in CSS pixels, same as pointer deltas — no
            // buffer multiplication needed.
            S.zoom.ox = S.zoom.panOxStart + dx;
            S.zoom.oy = S.zoom.panOyStart + dy;
            _redraw();
        }
    });
    cv.addEventListener("pointerup", e => {
        if (_zoomDrag.active) {
            _zoomDrag.active = false;
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            if (S.canvas) S.canvas.style.cursor = _spaceHeld ? "grab" : "";
            if (!_spaceHeld) setTool(S.tool);
            return;
        }
        if (S.zoom.panning) {
            const didMove = S.zoom._panMoved;
            S.zoom.panning = false;
            S.zoom._panMoved = false;
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            setTool(S.tool); // restore cursor
            // Right-click without drag → context menu
            if (e.button === 2 && !didMove) {
                _showCtxMenu(e.clientX, e.clientY);
            }
        }
    });

    // === ZOOM (wheel) ===
    cv.addEventListener("wheel", e => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        C.zoomAt(e.clientX, e.clientY, factor);
        updateStatus();
        _redraw();
    }, { passive: false });

    // Tools whose live preview depends on revealing existing canvas
    // pixels (eraser uncovers what was underneath; smudge/blur/etc.
    // sample current pixels every frame). The full WebGL document
    // texture re-upload at commit-time isn't fast enough for live
    // feedback on these — Canvas 2D handles the document during the
    // drag, then WebGL refreshes once on release.
    const WEBGL_LIVE_FALLBACK_TOOLS = new Set([
      "eraser", "smudge", "blur", "pixelate", "dodge", "liquify", "clone",
    ]);

    function _beginWebGLLiveFallbackIfNeeded() {
      var P = window.StudioCanvasWebGLPreview;
      if (!P || typeof P.isEnabled !== "function" || !P.isEnabled()) return;
      // Mask / region painting also depends on live visual reveal of the
      // underlying document — fall back regardless of which tool is
      // active when in those modes.
      var destructiveTool = WEBGL_LIVE_FALLBACK_TOOLS.has(S.tool);
      var maskOrRegionEdit = !!S.editingMask || !!S.regionMode;
      if (!destructiveTool && !maskOrRegionEdit) return;
      try { P.beginLiveCanvasFallback(S.tool); } catch (e) { /* ignore */ }
    }
    function _endWebGLLiveFallback() {
      var P = window.StudioCanvasWebGLPreview;
      if (P && typeof P.endLiveCanvasFallback === "function") {
        try { P.endLiveCanvasFallback(S.tool); } catch (e) { /* ignore */ }
      }
    }

    // === DRAWING / TOOLS ===
    cv.addEventListener("pointerdown", e => {
        if (e.button !== 0 || S.drawing) return;
        // CT2. Every finger after the first in a multi-touch gesture, and every
        // pen after the first on a shared display, reports `isPrimary === false`.
        // Nothing checked it, so a second contact opened a second stroke into
        // the same buffers.
        if (window.StudioInput && !window.StudioInput.isDrivingPointer(e)) return;
        // Suppress brush stroke if this click just dismissed the context menu
        if (_ctxMenuJustClosed) { _ctxMenuJustClosed = false; return; }
        if (S.zoom.panning || _spaceHeld) return;
        if (S.studioMode === "img2img") return;
        // Block tool actions while the Develop module is active. Wheel zoom
        // and spacebar pan still work because they don't go through pointerdown.
        if (window.StudioModules && window.StudioModules.activeId === "develop") return;
        const p = pos(e);

        // Ctrl-click eyedropper — pick color without switching tools
        if (e.ctrlKey && !e.shiftKey && !e.altKey && S.tool !== "transform" && S.tool !== "text") {
            C.pickColor(p); updateColorUI(); _redraw(); return;
        }

        // Shift-drag brush resize — horizontal drag adjusts size
        // Excludes shape (shift = constrain proportions) and selection-adjacent tools
        // The mask brush is a tool of its own here (the Extension painted masks
        // with "brush"), and it was left off this list, so Shift-drag painted
        // mask instead of resizing. It keeps its size in S.brushSize like the rest.
        if (e.shiftKey && !e.ctrlKey && !e.altKey &&
            ["mask", "brush", "eraser", "smudge", "blur", "dodge", "clone", "liquify", "pixelate"].includes(S.tool)) {
            _brushResizing = { startX: e.clientX, startY: e.clientY, startSize: S.brushSize };
            _capture(cv, e.pointerId);
            S.canvas.style.cursor = "ew-resize";
            return;
        }

        if (S.tool === "eyedropper") { C.pickColor(p); updateColorUI(); _redraw(); return; }
        if (S.tool === "fill") {
            // CT12: a fill that changes nothing leaves history as it was.
            const undo = S.undoStack.slice(), redo = S.redoStack.slice(), dirty = S._canvasDirty;
            C.saveUndo("Flood fill");
            if (!C.floodFill(p)) { S.undoStack = undo; S.redoStack = redo; S._canvasDirty = dirty; }
            renderHistoryPanel(); _redraw(); return;
        }

        // Wand
        if (S.tool === "wand") {
            const mod = getSelModifier(e);
            C.beginSelectionStep("Select: Magic wand");   // S6: closed below
            const result = C.magicWandSelect(p);
            if (result) {
                if (C.applySelection(result.mask, mod, { maskBased: true })) startMarchingAnts();   // CT4
                else stopMarchingAnts();
            }
            C.endSelectionStep(); renderHistoryPanel();
            _redraw(); return;
        }

        // Transform
        if (S.tool === "transform") {
            if (!S.transform.active) {
                // Begin transform
                const L = C.activeLayer(); if (!L) return;
                let bounds;
                const partOfLayer = !!(S.selection.active && S.selection.rect);
                if (partOfLayer) {
                    // CT11: inside the document (a shape's rect may reach past it).
                    const r = S.selection.rect;
                    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
                    const x1 = Math.min(S.W, Math.ceil(r.x + r.w)), y1 = Math.min(S.H, Math.ceil(r.y + r.h));
                    bounds = x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
                }
                else bounds = C.getLayerContentBounds(L);
                if (!bounds) return;
                const redoBefore = S.redoStack.slice();
                C.saveStructuralUndo("Transform");
                const undoEntry = S.undoStack[S.undoStack.length - 1];
                const origData = L.ctx.getImageData(0, 0, S.W, S.H);
                // CT11: the selected SHAPE lifts, not its rectangle; Escape
                // gives the selection back with the pixels, and takes back
                // the step this begin pushed.
                const selectionBefore = partOfLayer ? C.selectionSnapshot() : null;
                const tc = C.liftSelection(L, bounds);
                S.transform = {
                    selectionBefore, undoEntry, redoBefore,
                    active: true, bounds: { ...bounds }, origBounds: { ...bounds },
                    originalData: origData,
                    layerIdx: S.activeLayerIdx, canvas: tc, ctx: tc.getContext("2d", { colorSpace: "srgb" }),
                    dragMode: null, dragStart: null, origDragBounds: null, rotation: 0,
                    flipH: false, flipV: false, aspectLock: false,
                    skewX: 0, skewY: 0, skewMode: false,
                    perspective: false, grid: null, dragGridPt: null,
                    warp: false, warpGrid: null, warpOrigGrid: null,
                    warpMode: "rigid", warpDensity: 3,
                    // M2: document pixels -> the floating canvas's, when the
                    // whole layer floats (a word mask can then follow it).
                    sourcePre: partOfLayer ? null : [1, 0, 0, 1, -bounds.x, -bounds.y]
                };
                C.selectionClear(); stopMarchingAnts();
                _redraw(); return;
            }
            // ── Perspective mode mousedown ──
            if (S.transform.perspective && S.transform.grid) {
                const grid = S.transform.grid;
                const tol = C.HANDLE_SIZE / S.zoom.scale;
                const gHit = C.gridHitTest(grid, p.x, p.y, tol);
                if (gHit) {
                    S.transform.dragGridPt = gHit;
                    S.transform.dragStart = { x: p.x, y: p.y };
                    S.transform._dragPtOrig = { ...grid[gHit.row][gHit.col] };
                    S.canvas.style.cursor = "move";
                    _capture(cv, e.pointerId); return;
                }
                // Check if inside the quad — if so, move all points
                if (_pointInGrid(grid, p.x, p.y)) {
                    S.transform.dragGridPt = "all";
                    S.transform.dragStart = { x: p.x, y: p.y };
                    // Snapshot all points for relative drag
                    S.transform._gridSnapshot = grid.map(row => row.map(pt => ({ ...pt })));
                    S.canvas.style.cursor = "move";
                    _capture(cv, e.pointerId); return;
                }
                // Click outside — commit
                _commitTransform(); _redraw(); return;
            }
            // ── Warp mode mousedown ──
            if (S.transform.warp && S.transform.warpGrid) {
                const grid = S.transform.warpGrid;
                const tol = C.HANDLE_SIZE / S.zoom.scale;
                const gHit = C.gridHitTest(grid, p.x, p.y, tol);
                if (gHit) {
                    S.transform.dragGridPt = gHit;
                    S.transform.dragStart = { x: p.x, y: p.y };
                    S.transform._dragPtOrig = { ...grid[gHit.row][gHit.col] };
                    S.canvas.style.cursor = "move";
                    _capture(cv, e.pointerId); return;
                }
                // Inside bounds = move all
                if (p.x >= S.transform.bounds.x && p.x <= S.transform.bounds.x + S.transform.bounds.w &&
                    p.y >= S.transform.bounds.y && p.y <= S.transform.bounds.y + S.transform.bounds.h) {
                    S.transform.dragGridPt = "all";
                    S.transform.dragStart = { x: p.x, y: p.y };
                    S.transform._gridSnapshot = grid.map(row => row.map(pt => ({ ...pt })));
                    S.canvas.style.cursor = "move";
                    _capture(cv, e.pointerId); return;
                }
                _commitTransform(); _redraw(); return;
            }
            // Hit test all handles (corners, edges, rotation, body)
            const hit = C.transformHitTest(p.x, p.y);
            if (!hit) { _commitTransform(); _redraw(); return; }
            if (hit === "rotate") {
                const b = S.transform.bounds;
                S.transform.dragMode = "rotate"; S.transform.dragStart = { x: p.x, y: p.y };
                S.transform.origDragBounds = { ...b }; S.transform._rotStartAngle = S.transform.rotation || 0;
                S.canvas.style.cursor = "grabbing";
                _capture(cv, e.pointerId); return;
            }
            S.transform.dragMode = hit; S.transform.dragStart = { x: p.x, y: p.y };
            S.transform.origDragBounds = { ...S.transform.bounds };
            S.transform._skewStartX = S.transform.skewX || 0;
            S.transform._skewStartY = S.transform.skewY || 0;
            S.canvas.style.cursor = _transformCursor(hit, S.transform.rotation || 0, S.transform.skewMode);
            _capture(cv, e.pointerId); return;
        }

        // Selection tools — preventDefault stops browser from re-rasterizing canvas
        if (S.tool === "select" || S.tool === "ellipse") {
            e.preventDefault();
            C.beginSelectionStep(S.tool === "select" ? "Select: Rectangle" : "Select: Ellipse");   // S6
            S._selModifier = getSelModifier(e);
            S.selection.dragging = true; S.selection.startX = Math.round(p.x); S.selection.startY = Math.round(p.y);
            // CT4: the drag is a DRAFT. Writing it into `rect` overwrote the
            // committed selection's bounds before the gesture was accepted.
            S.selection.draft = { x: S.selection.startX, y: S.selection.startY, w: 0, h: 0 };
            _redraw(); return;
        }
        if (S.tool === "lasso") {
            e.preventDefault();
            C.beginSelectionStep("Select: Lasso");   // S6
            S._selModifier = getSelModifier(e);
            S.selection.dragging = true;
            S.selection.lassoPoints = [{ x: Math.round(p.x), y: Math.round(p.y) }];
            _redraw(); return;
        }
        if (S.tool === "polylasso") {
            e.preventDefault();
            const px2 = Math.round(p.x), py2 = Math.round(p.y);
            if (!S._polyPoints) { C.beginSelectionStep("Select: Polygon lasso"); S._polyPoints = [{ x: px2, y: py2 }]; _redraw(); return; }
            const first = S._polyPoints[0];
            if (Math.hypot(px2 - first.x, py2 - first.y) < 10 || e.detail >= 2) {
                _finishPolyLasso(e); C.endSelectionStep(); renderHistoryPanel(); return;
            }
            S._polyPoints.push({ x: px2, y: py2 }); _redraw(); return;
        }

        // Magnetic lasso
        if (S.tool === "maglasso") {
            e.preventDefault();
            const px2 = Math.round(p.x), py2 = Math.round(p.y);
            if (!S._magAnchors) {
                C.beginSelectionStep("Select: Magnetic lasso");   // S6
                // First click — compute edge map once, place first anchor
                if (window.showToast) showToast(_i18n("canvas.inpaint.computingEdges", "Computing edges..."), "info");
                setTimeout(() => {
                    S._magEdgeMap = C.magneticEdgeMap();
                    S._magAnchors = [{ x: px2, y: py2 }];
                    S._magPaths = [];
                    S._magLivePath = null;
                    if (window.showToast) showToast(_i18n("canvas.inpaint.clickToAdd", "Click to add points, close or double-click to finish"), "info");
                    _redraw();
                }, 10);
                return;
            }
            // Close if near first anchor or double-click
            const first = S._magAnchors[0];
            if (Math.hypot(px2 - first.x, py2 - first.y) < 12 || e.detail >= 2) {
                _finishMagLasso(e); C.endSelectionStep(); renderHistoryPanel(); return;
            }
            // Add path from last anchor to click point
            const last = S._magAnchors[S._magAnchors.length - 1];
            const path = C.magneticPath(S._magEdgeMap, S.W, S.H, last.x, last.y, px2, py2, 40);
            S._magPaths.push(path);
            S._magAnchors.push({ x: px2, y: py2 });
            S._magLivePath = null;
            _redraw(); return;
        }

        // Crop — preventDefault stops browser from re-rasterizing canvas
        if (S.tool === "crop") {
            e.preventDefault();
            S.selection.dragging = true; S.selection.startX = Math.round(p.x); S.selection.startY = Math.round(p.y);
            S.selection.draft = { x: S.selection.startX, y: S.selection.startY, w: 0, h: 0 };   // CT4
            _redraw(); return;
        }

        // Gradient
        if (S.tool === "gradient") {
            S._gradientStart = { x: p.x, y: p.y }; S._gradientDragging = true;
            _capture(cv, e.pointerId); return;
        }

        // Shape
        if (S.tool === "shape") {
            S._shapeStart = { x: p.x, y: p.y }; S._shapeEnd = null; S._shapeDragging = true;
            _capture(cv, e.pointerId); return;
        }

        // Clone
        if (S.tool === "clone") {
            // CT10 Patch: no source; the brush marks what Smart Patch fills.
            if (S._cloneMode === "patch") {
                if (!C.noteStrokeUndo("Smart Patch")) return;
                S.stroke.points = [];
                S.stroke.lx = p.x; S.stroke.ly = p.y; S.stroke.lp = p.pressure;
                _capture(cv, e.pointerId);
                C.patchBegin(); C.patchDab(p.x, p.y, p.pressure); _redraw(); return;
            }
            if (e.altKey) { S._cloneSource = { x: p.x, y: p.y }; S._cloneOffset = null; return; }
            if (!S._cloneSource) return;
            if (!C.noteStrokeUndo("Clone stamp")) return;
            if (!S._cloneOffset) S._cloneOffset = { dx: S._cloneSource.x - p.x, dy: S._cloneSource.y - p.y };
            _beginWebGLLiveFallbackIfNeeded();
            S.stroke.points = [];
            S.stroke.lx = p.x; S.stroke.ly = p.y; S.stroke.lp = p.pressure;
            _capture(cv, e.pointerId);
            C.cloneStamp(p.x, p.y, p.pressure); _redraw(); return;
        }

        // Liquify
        if (S.tool === "liquify") {
            if (!C.noteStrokeUndo("Liquify")) return;
            _beginWebGLLiveFallbackIfNeeded();
            S.stroke.points = []; S.stroke.lx = p.x; S.stroke.ly = p.y; S.stroke.lp = p.pressure;
            S.stroke._liquifyDist = 0; // accumulated distance for spacing
            _capture(cv, e.pointerId);
            C.cursorPos = { x: p.x, y: p.y }; _redraw(); return;
        }

        // Text tool
        if (S.tool === "text") {
            _showTextOverlay(p, e); return;
        }

        // Region painting
        if (S.regionMode && C.activeRegion() && (S.tool === "brush" || S.tool === "eraser")) {
            if (!C.noteStrokeUndo("Region paint: " + C.activeRegion().name)) return;
            window.Education?.maybeShowTip?.("regions");
            S.drawing = true; _capture(cv, e.pointerId);
            _beginWebGLLiveFallbackIfNeeded();
            if (S.tool === "eraser") C.regionEraseMove(p.x, p.y, p.x, p.y);
            else C.regionPaintAt(p.x, p.y);
            S.stroke.lx = p.x; S.stroke.ly = p.y;
            C.cursorPos = { x: p.x, y: p.y }; _redraw(); return;
        }

        // Auto-select nearest paint layer if active layer is an adjustment layer
        if (!S.editingMask && S.layers[S.activeLayerIdx]?.type === "adjustment") {
            let found = -1;
            for (let _i = S.activeLayerIdx - 1; _i >= 0; _i--) {
                if (S.layers[_i].type !== "adjustment") { found = _i; break; }
            }
            if (found < 0) {
                for (let _i = S.activeLayerIdx + 1; _i < S.layers.length; _i++) {
                    if (S.layers[_i].type !== "adjustment") { found = _i; break; }
                }
            }
            if (found >= 0) {
                S.activeLayerIdx = found;
                renderLayerPanel();
            } else {
                return; // no paint layer anywhere, do nothing
            }
        }

        // Brush/eraser/smudge/blur/dodge — only if click is within document bounds
        if (p.x < 0 || p.y < 0 || p.x >= S.W || p.y >= S.H) return;
        if (!C.noteStrokeUndo()) return;
        S.drawing = true; _capture(cv, e.pointerId);
        _beginWebGLLiveFallbackIfNeeded();
        const T = C.drawTarget();
        if (S.tool === "smudge") { S.stroke.points = []; C.smudgeInit(T.ctx, p.x, p.y); S.stroke.lx = p.x; S.stroke.ly = p.y; S.stroke.lp = p.pressure; }
        else if (S.tool === "blur") { S.stroke.points = []; C.blurAt(T.ctx, p.x, p.y, p.pressure); S.stroke.lx = p.x; S.stroke.ly = p.y; S.stroke.lp = p.pressure; }
        else if (S.tool === "pixelate") { S.stroke.points = []; C.pixelateAt(T.ctx, p.x, p.y, p.pressure); S.stroke.lx = p.x; S.stroke.ly = p.y; S.stroke.lp = p.pressure; }
        else if (S.tool === "dodge") { S.stroke.points = []; S.stroke.lx = p.x; S.stroke.ly = p.y; S.stroke.lp = p.pressure; C.dodgeBurnAt(T.ctx, p.x, p.y, p.pressure); }
        else {
            C.beginStroke(p.x, p.y, p.pressure);
            // U3. Legacy has already opened the transaction -- undo record,
            // locked commit target, revision -- so V2 is offered the contact
            // AFTER that, and only produces coverage into the slot it created.
            // A refusal here is not an error: it means this combination is not
            // in U3's slice and Legacy keeps the stroke.
            const _v2 = window.StudioBrushV2Adapter;
            if (_v2 && _v2.isEnabled()) _v2.begin(S, C, e, (cx, cy) => C.screenToDoc(cx, cy));
        }
        C.cursorPos = { x: p.x, y: p.y }; _redraw();
    });

    cv.addEventListener("pointermove", e => {
        if (S.drawing && S.stroke.pointerId != null && e.pointerId !== S.stroke.pointerId) return;
        if (S.drawing && !C.strokeTargetIsCurrent()) { C.abortStroke(); _redraw(); return; }
        if (S.zoom.panning) return;
        if (S.studioMode === "img2img") return;
        const p = pos(e);
        C.cursorPos = { x: p.x, y: p.y };

        // Shift-drag brush resize: horizontal drag only.
        //
        // The comment here said "horizontal = size, vertical = opacity" and
        // the declaration above promised a `startOpacity`. Neither existed:
        // `dy` is never read, `startOpacity` is never written, and dragging
        // vertically has always done nothing. Described rather than
        // implemented, so the description goes.
        //
        // AR8.9 SECOND SITE. The clamp was `Math.min(100, ...)` while the Size
        // control offers up to 500 -- the identical defect fixed in
        // `canvas.brushSize.increase`, in the other place that writes
        // `S.brushSize`. A brush set to 300 dropped to 100 the moment the
        // owner shift-dragged it, which is worse here than on the key: a drag
        // is how you make a fine adjustment.
        //
        // Read from the control, for the reason given there: two parts of one
        // codebase restating a maximum is how they come to disagree.
        if (_brushResizing) {
            const dx = e.clientX - _brushResizing.startX;
            const sizeControl = document.querySelector('[data-key="size"]');
            const floor = Number(sizeControl && sizeControl.dataset.min) || 1;
            const ceiling = Number(sizeControl && sizeControl.dataset.max) || 500;
            S.brushSize = Math.max(floor, Math.min(
                ceiling, Math.round(_brushResizing.startSize + dx * 0.5)));
            _syncCtxBar();
            _redraw();
            return;
        }

        // Magnetic lasso live preview (throttled)
        if (S.tool === "maglasso" && S._magAnchors && S._magEdgeMap) {
            const now = performance.now();
            if (!S._magLastPreview || now - S._magLastPreview > 66) { // ~15fps
                S._magLastPreview = now;
                const last = S._magAnchors[S._magAnchors.length - 1];
                S._magLivePath = C.magneticPath(S._magEdgeMap, S.W, S.H, last.x, last.y, Math.round(p.x), Math.round(p.y), 40);
            }
            _redraw(); return;
        }

        // Transform hover cursor (when active but not dragging)
        if (S.tool === "transform" && S.transform.active && !S.transform.dragMode && !S.transform.dragGridPt) {
            if (S.transform.perspective && S.transform.grid) {
                const tol = C.HANDLE_SIZE / S.zoom.scale;
                const gHit = C.gridHitTest(S.transform.grid, p.x, p.y, tol);
                S.canvas.style.cursor = gHit ? "move" : (_pointInGrid(S.transform.grid, p.x, p.y) ? "move" : "default");
            } else if (S.transform.warp && S.transform.warpGrid) {
                const tol = C.HANDLE_SIZE / S.zoom.scale;
                const gHit = C.gridHitTest(S.transform.warpGrid, p.x, p.y, tol);
                S.canvas.style.cursor = gHit ? "move" : "default";
            } else {
                const hover = C.transformHitTest(p.x, p.y);
                S.canvas.style.cursor = _transformCursor(hover, S.transform.rotation || 0, S.transform.skewMode);
            }
            return;
        }

        // Perspective grid drag
        if (S.tool === "transform" && S.transform.perspective && S.transform.dragGridPt) {
            const dx = p.x - S.transform.dragStart.x, dy = p.y - S.transform.dragStart.y;
            if (S.transform.dragGridPt === "all") {
                const snap = S.transform._gridSnapshot;
                const grid = S.transform.grid;
                for (let i = 0; i < grid.length; i++) {
                    for (let j = 0; j < grid[i].length; j++) {
                        grid[i][j] = { x: snap[i][j].x + dx, y: snap[i][j].y + dy };
                    }
                }
            } else {
                const { row, col } = S.transform.dragGridPt;
                const orig = S.transform._dragPtOrig;
                S.transform.grid[row][col] = { x: orig.x + dx, y: orig.y + dy };
            }
            _redraw(); return;
        }

        // Warp grid drag
        if (S.tool === "transform" && S.transform.warp && S.transform.dragGridPt) {
            const dx = p.x - S.transform.dragStart.x, dy = p.y - S.transform.dragStart.y;
            if (S.transform.dragGridPt === "all") {
                const snap = S.transform._gridSnapshot;
                const grid = S.transform.warpGrid;
                for (let i = 0; i < grid.length; i++) {
                    for (let j = 0; j < grid[i].length; j++) {
                        grid[i][j] = { x: snap[i][j].x + dx, y: snap[i][j].y + dy };
                    }
                }
            } else {
                const { row, col } = S.transform.dragGridPt;
                const orig = S.transform._dragPtOrig;
                S.transform.warpGrid[row][col] = { x: orig.x + dx, y: orig.y + dy };
            }
            _redraw(); return;
        }

        // Transform drag
        if (S.tool === "transform" && S.transform.active && S.transform.dragMode) {
            if (S.transform.dragMode === "rotate") {
                const b = S.transform.bounds;
                const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
                const startAngle = Math.atan2(S.transform.dragStart.y - cy, S.transform.dragStart.x - cx);
                const curAngle = Math.atan2(p.y - cy, p.x - cx);
                S.transform.rotation = (S.transform._rotStartAngle || 0) + (curAngle - startAngle);
            } else {
                const dx = p.x - S.transform.dragStart.x, dy = p.y - S.transform.dragStart.y;
                const ob = S.transform.origDragBounds, b = S.transform.bounds;
                const mode = S.transform.dragMode;
                // Skew mode: edge handles shear instead of resize
                const isEdge = mode === "n" || mode === "s" || mode === "e" || mode === "w";
                if (S.transform.skewMode && isEdge) {
                    const startSkX = S.transform._skewStartX || 0;
                    const startSkY = S.transform._skewStartY || 0;
                    if (mode === "n") S.transform.skewX = startSkX - dx / (b.h / 2);
                    else if (mode === "s") S.transform.skewX = startSkX + dx / (b.h / 2);
                    else if (mode === "w") S.transform.skewY = startSkY - dy / (b.w / 2);
                    else if (mode === "e") S.transform.skewY = startSkY + dy / (b.w / 2);
                } else {
                switch (mode) {
                    case "move": b.x = ob.x + dx; b.y = ob.y + dy; break;
                    case "nw": b.x = ob.x + dx; b.y = ob.y + dy; b.w = ob.w - dx; b.h = ob.h - dy; break;
                    case "ne": b.y = ob.y + dy; b.w = ob.w + dx; b.h = ob.h - dy; break;
                    case "sw": b.x = ob.x + dx; b.w = ob.w - dx; b.h = ob.h + dy; break;
                    case "se": b.w = ob.w + dx; b.h = ob.h + dy; break;
                    case "n": b.y = ob.y + dy; b.h = ob.h - dy; break;
                    case "s": b.h = ob.h + dy; break;
                    case "w": b.x = ob.x + dx; b.w = ob.w - dx; break;
                    case "e": b.w = ob.w + dx; break;
                }
                // Aspect ratio constraint on corner handles:
                // When aspectLock is OFF: Shift = constrain proportions
                // When aspectLock is ON: proportional by default, Shift = free scale
                const wantLock = S.transform.aspectLock ? !e.shiftKey : e.shiftKey;
                if (wantLock && ob.w > 0 && ob.h > 0 && (mode === "nw" || mode === "ne" || mode === "sw" || mode === "se")) {
                    const aspect = ob.w / ob.h;
                    if (b.w / b.h > aspect) {
                        const newH = b.w / aspect;
                        if (mode === "nw" || mode === "ne") b.y = b.y + b.h - newH;
                        b.h = newH;
                    } else {
                        const newW = b.h * aspect;
                        if (mode === "nw" || mode === "sw") b.x = b.x + b.w - newW;
                        b.w = newW;
                    }
                }
                if (b.w < 4) b.w = 4; if (b.h < 4) b.h = 4;
                }
            }
            _redraw(); return;
        }

        // Selection drag
        if ((S.tool === "select" || S.tool === "ellipse") && S.selection.dragging) {
            let w = Math.abs(Math.round(p.x) - S.selection.startX);
            let h = Math.abs(Math.round(p.y) - S.selection.startY);
            if (e.shiftKey) { const sz = Math.max(w, h); w = sz; h = sz; }
            const sx = Math.round(p.x) < S.selection.startX ? S.selection.startX - w : S.selection.startX;
            const sy = Math.round(p.y) < S.selection.startY ? S.selection.startY - h : S.selection.startY;
            S.selection.draft = { x: sx, y: sy, w: w, h: h };
            _redraw(); return;
        }
        if (S.tool === "lasso" && S.selection.dragging) {
            if (S.selection.lassoPoints) S.selection.lassoPoints.push({ x: Math.round(p.x), y: Math.round(p.y) });
            _redraw(); return;
        }

        // Crop drag
        if (S.tool === "crop" && S.selection.dragging) {
            let w = Math.abs(Math.round(p.x) - S.selection.startX);
            let h = Math.abs(Math.round(p.y) - S.selection.startY);
            // Ratio constraint: always enforce when a ratio is selected; Shift=square in free mode
            const wantConstrain = S._cropRatio > 0 || e.shiftKey;
            if (wantConstrain) {
                const ratio = S._cropRatio || 1;
                if (w / h > ratio) w = Math.round(h * ratio);
                else h = Math.round(w / ratio);
            }
            // Snap to multiples of 8 (generation-friendly)
            w = Math.max(8, Math.round(w / 8) * 8);
            h = Math.max(8, Math.round(h / 8) * 8);
            const sx = Math.round(p.x) < S.selection.startX ? S.selection.startX - w : S.selection.startX;
            const sy = Math.round(p.y) < S.selection.startY ? S.selection.startY - h : S.selection.startY;
            S.selection.draft = { x: sx, y: sy, w, h };
            // Draw crop preview
            C.composite();
            const c = S.ctx, z = S.zoom, r = S.selection.draft;
            C.applyDisplayTransform(c);
            c.save();
            c.fillStyle = "rgba(0,0,0,0.5)";
            c.fillRect(0, 0, S.W, r.y);
            c.fillRect(0, r.y + r.h, S.W, S.H - r.y - r.h);
            c.fillRect(0, r.y, r.x, r.h);
            c.fillRect(r.x + r.w, r.y, S.W - r.x - r.w, r.h);
            c.strokeStyle = "#fff"; c.lineWidth = 1.5 / z.scale; c.setLineDash([]);
            c.strokeRect(r.x, r.y, r.w, r.h);
            // Dimension label
            c.fillStyle = "rgba(0,0,0,0.7)"; c.font = `${11 / z.scale}px sans-serif`;
            c.textAlign = "center"; c.fillStyle = "#fff";
            c.fillText(`${r.w} × ${r.h}`, r.x + r.w / 2, r.y + r.h + 14 / z.scale);
            c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
            drawCursor(); return;
        }

        // Gradient drag
        if (S.tool === "gradient" && S._gradientDragging) {
            S._gradientEnd = { x: p.x, y: p.y };
            C.composite();
            const c = S.ctx, z = S.zoom;
            C.applyDisplayTransform(c);
            c.save(); c.strokeStyle = "rgba(255,255,255,0.5)"; c.lineWidth = 1 / z.scale;
            c.setLineDash([4 / z.scale, 4 / z.scale]);
            c.beginPath(); c.moveTo(S._gradientStart.x, S._gradientStart.y); c.lineTo(p.x, p.y); c.stroke();
            c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
            drawCursor(); return;
        }

        // Shape drag
        if (S.tool === "shape" && S._shapeDragging) {
            let ex = p.x, ey = p.y;
            if (e.shiftKey) {
                const dx = ex - S._shapeStart.x, dy = ey - S._shapeStart.y;
                const sz = Math.max(Math.abs(dx), Math.abs(dy));
                ex = S._shapeStart.x + sz * Math.sign(dx || 1);
                ey = S._shapeStart.y + sz * Math.sign(dy || 1);
            }
            S._shapeEnd = { x: ex, y: ey };
            C.composite();
            const c = S.ctx, z = S.zoom;
            C.applyDisplayTransform(c);
            c.save();
            c.strokeStyle = C.drawColor(); c.fillStyle = C.drawColor();
            c.lineWidth = C.brushPx(); c.globalAlpha = S.brushOpacity;
            C.drawShapePath(c, S._shapeMode, S._shapeStart.x, S._shapeStart.y, ex, ey, S._shapeFilled);
            c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
            drawCursor(); return;
        }

        // Clone drag
        if (S.tool === "clone" && S.drawing) {
            const sp = C.stab(p.x, p.y, p.pressure);
            const dx = sp.x - S.stroke.lx, dy = sp.y - S.stroke.ly;
            const dist = Math.hypot(dx, dy), step = Math.max(2, C.brushPx() * 0.4);
            const steps = Math.max(1, Math.ceil(dist / step));
            const dab = S._patchMask ? C.patchDab : C.cloneStamp;   // CT10 Patch
            for (let i = 1; i <= steps; i++) { const t = i / steps; dab(S.stroke.lx + dx * t, S.stroke.ly + dy * t, sp.p); }
            S.stroke.lx = sp.x; S.stroke.ly = sp.y; S.stroke.lp = sp.p;
            _redraw(); return;
        }

        // Liquify drag
        if (S.tool === "liquify" && S.drawing) {
            const sp = C.stab(p.x, p.y, p.pressure);
            const dx = sp.x - S.stroke.lx, dy = sp.y - S.stroke.ly;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.5) { _redraw(); return; }
            // Spacing: only fire dabs at intervals of brushSize * liquifySpacing
            const spacing = Math.max(1, C.brushPx() * (S.liquifySpacing || 0.2));
            S.stroke._liquifyDist = (S.stroke._liquifyDist || 0) + dist;
            if (S.stroke._liquifyDist >= spacing) {
                // Normalize direction for consistent displacement regardless of speed
                const nx = dx / dist, ny = dy / dist;
                C.liquifyPush(C.drawTarget().ctx, sp.x, sp.y, nx * spacing, ny * spacing, sp.p);
                S.stroke._liquifyDist = 0;
            }
            S.stroke.lx = sp.x; S.stroke.ly = sp.y; S.stroke.lp = sp.p;
            _redraw(); return;
        }

        // Region paint move
        if (S.regionMode && S.drawing && C.activeRegion() && (S.tool === "brush" || S.tool === "eraser")) {
            if (S.tool === "eraser") C.regionEraseMove(S.stroke.lx, S.stroke.ly, p.x, p.y);
            else C.regionPaintMove(S.stroke.lx, S.stroke.ly, p.x, p.y);
            S.stroke.lx = p.x; S.stroke.ly = p.y;
            _redraw(); return;
        }

        // Brush/eraser/smudge/blur/dodge move
        if (!S.drawing) { _redraw(); return; }
        const T = C.drawTarget();
        // CT2. A pointermove fired once per frame can stand for a dozen
        // physical samples, and the browser keeps the ones it merged.
        // `getCoalescedEvents` had ZERO occurrences in this codebase, so a fast
        // stroke was always drawn from whatever survived the frame boundary --
        // which is exactly the "fast mouse stroke" and "corners and curves"
        // cases the brush acceptance has to pass.
        //
        // Every sample goes through the SAME stabilizer and the SAME plot, in
        // order. On a slow stroke the list is one long and this is what the
        // single-sample version did; on a fast one it is the samples that used
        // to be thrown away.
        // U3. V2 takes the RAW event: section 17 requires its own normalizer to
        // see the browser's coalesced samples, and handing it Legacy's
        // already-normalized stream would put two normalizers in series.
        const _v2 = window.StudioBrushV2Adapter;
        if (_v2 && _v2.isActive()) {
            _v2.addFromEvent(S, e, (cx, cy) => C.screenToDoc(cx, cy));
            if (S.stroke.alphaMap) C.composite(true); else C.composite();
            drawCursor();
            return;
        }
        const stream = posSamples(e);
        for (let si = 0; si < stream.length; si++) {
            const s = stream[si];
            // BE11. The pen state and the timestamp reach the engine
            // here and nowhere else. CT2 has produced both on every sample
            // since it landed; nothing had ever asked for them.
            if (C.noteSample) C.noteSample(s);
            const sp = C.stab(s.x, s.y, s.pressure);
            if (S.tool === "smudge") { C.smudgeStroke(T.ctx, S.stroke.lx, S.stroke.ly, sp.x, sp.y, S.stroke.lp, sp.p); S.stroke.lx = sp.x; S.stroke.ly = sp.y; S.stroke.lp = sp.p; }
            else if (S.tool === "blur") { C.blurAt(T.ctx, sp.x, sp.y, sp.p); }
            else if (S.tool === "pixelate") { C.pixelateAt(T.ctx, sp.x, sp.y, sp.p); }
            else if (S.tool === "dodge") { C.dodgeBurnStroke(T.ctx, S.stroke.lx, S.stroke.ly, sp.x, sp.y, sp.p); S.stroke.lx = sp.x; S.stroke.ly = sp.y; S.stroke.lp = sp.p; }
            else { C.plotTo(sp.x, sp.y, sp.p); }
        }
        if (S.tool === "brush" && S.stroke.alphaMap) C.composite(true);
        else C.composite();
        drawCursor();
    });

    cv.addEventListener("pointerup", e => {
        if (S.drawing && S.stroke.pointerId != null && e.pointerId !== S.stroke.pointerId) return;
        if (S.drawing && !C.strokeTargetIsCurrent()) { C.abortStroke(); _redraw(); return; }
        // Shift-drag brush resize end
        if (_brushResizing) {
            _brushResizing = null;
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            setTool(S.tool); // restore cursor
            _redraw();
            return;
        }
        // Transform up
        if (S.tool === "transform" && S.transform.active) {
            S.transform.dragMode = null; S.transform.dragStart = null;
            S.transform.dragGridPt = null; S.transform._dragPtOrig = null; S.transform._gridSnapshot = null;
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            return;
        }
        // Selection up
        if ((S.tool === "select") && S.selection.dragging) {
            S.selection.dragging = false;
            _finalizeMarquee(); C.endSelectionStep(); renderHistoryPanel(); return;
        }
        if (S.tool === "ellipse" && S.selection.dragging) {
            S.selection.dragging = false;
            _finalizeEllipse(); C.endSelectionStep(); renderHistoryPanel(); return;
        }
        if (S.tool === "lasso" && S.selection.dragging) {
            S.selection.dragging = false;
            _finalizeLasso(); C.endSelectionStep(); renderHistoryPanel(); return;
        }
        // Crop up
        if (S.tool === "crop" && S.selection.dragging) {
            S.selection.dragging = false;
            _finalizeCrop(); return;
        }
        // Gradient up
        if (S.tool === "gradient" && S._gradientDragging) {
            S._gradientDragging = false;
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            if (S._gradientStart && S._gradientEnd && Math.hypot(S._gradientEnd.x - S._gradientStart.x, S._gradientEnd.y - S._gradientStart.y) >= 3) {
                C.saveUndo("Gradient");
                C.drawGradient(S._gradientStart, S._gradientEnd, S._gradientMode);
            }
            renderHistoryPanel(); _redraw(); return;
        }
        // Shape up
        if (S.tool === "shape" && S._shapeDragging) {
            S._shapeDragging = false;
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            if (S._shapeStart && S._shapeEnd && Math.hypot(S._shapeEnd.x - S._shapeStart.x, S._shapeEnd.y - S._shapeStart.y) >= 2) {
                C.saveUndo("Shape");
                C.commitShape(S._shapeStart, S._shapeEnd, S._shapeMode, S._shapeFilled);
            }
            renderHistoryPanel(); _redraw(); return;
        }
        // Liquify up — clear snapshot and spacing state
        if (S.tool === "liquify" && S.drawing) {
            C.clearStrokeUndo();
            S.drawing = false;
            _endWebGLLiveFallback();
            S._liquifySnapshot = null;
            S.stroke._liquifyDist = 0;
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            renderHistoryPanel(); _redraw(); return;
        }
        // Clone up
        if (S.tool === "clone" && S.drawing) {
            if (S._patchMask) _smartPatchSaid(C.patchEnd());   // CT10 Patch
            C.clearStrokeUndo();
            S.drawing = false;
            _endWebGLLiveFallback();
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            renderHistoryPanel(); _redraw(); return;
        }
        // Regular stroke up
        if (S.drawing) {
            try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
            // BE9. FINISH THE LINE BEFORE COMMITTING IT.
            //
            // The stabiliser is a lagging filter, so the last dab sits behind
            // where the pointer actually stopped -- by up to the smoothing
            // window, which at Smoothing 6 is 36 screen pixels. The stroke
            // visibly falls short of where the owner lifted the pen, and every
            // mark ends in the wrong place by an amount that depends on a
            // setting that is supposed to be about steadiness.
            //
            // `finishStroke` walks the remaining distance from the last dab to
            // the true final pointer position. It is not an unconditional extra
            // dab -- the brief forbids that, and BE3's spacing debt still
            // governs whether any dab is due at all, so a stroke that already
            // ended on the pointer emits nothing.
            if ((S.tool === "brush" || S.tool === "eraser" || S.tool === "mask") && !S.regionMode) {
                // U3-V. THE TWO ENDPOINT COMPLETIONS ARE MUTUALLY EXCLUSIVE.
                //
                // `finishStroke` walks from LEGACY's last dab (`S.stroke.lx/ly`)
                // to the release point. During a V2 stroke Legacy never plots --
                // the pointermove handler above returns early -- so its last dab
                // is still the POINTER-DOWN point, and this drew a straight line
                // from where the stroke started to where it ended.
                //
                // Owner-visible as: "I drew a Z and it turned it into an
                // hourglass." Measured at 43,909 extra pixels on a 1024 square
                // Z, exactly one extra full-length diagonal.
                //
                // `pointerleave` already had this seam; this path did not, which
                // is why U3's own browser journeys never saw it -- they finish
                // through the adapter directly.
                const _v2 = window.StudioBrushV2Adapter;
                if (_v2 && _v2.isActive()) {
                    _v2.finish(S, e, (cx, cy) => C.screenToDoc(cx, cy));
                } else if (C.finishStroke) {
                    const fp = window.StudioInput
                        ? window.StudioInput.normalize(e, (cx, cy) => C.screenToDoc(cx, cy))
                        : null;
                    if (fp) C.finishStroke(fp.x, fp.y, fp.pressure);
                }
                C.commitStroke();
            }
            S.smudgeBuffer = null;
            if (S.tool === "brush" && !S.editingMask) C.addColor(S.color);
        }
        // CT2: the transaction closes on ANY pointer-up, including the tools
        // that paint straight to the layer and never call `commitStroke`.
        // Left open, their finished work would still be abortable.
        C.clearStrokeUndo();
        S.drawing = false;
        _endWebGLLiveFallback();
        _redraw();
        renderLayerPanel();
        renderHistoryPanel();
        // Notify Live Painting of canvas change
        if (window.Live && Live.active) Live.onCanvasChanged();
    });

    // CT2. Leaving the Canvas no longer ends a captured stroke.
    //
    // This used to COMMIT: drag past the edge of the viewport and the stroke
    // was finished for you, which is not how any paint application behaves and
    // is the reason pointer capture is taken in the first place. With capture
    // held every move and the eventual pointer-up are still delivered here, so
    // the stroke simply continues and finishes where the owner lets go.
    //
    // Without capture -- a browser that refused it, or a capture already lost
    // -- the old behaviour is exactly right, because no pointer-up is coming.
    cv.addEventListener("pointerleave", e => {
        if (S.drawing && S.stroke.pointerId != null && e.pointerId !== S.stroke.pointerId) return;
        if (S.drawing && !C.strokeTargetIsCurrent()) { C.abortStroke(); _redraw(); return; }
        const stillCaptured = typeof cv.hasPointerCapture === "function"
            && e && typeof e.pointerId === "number"
            && cv.hasPointerCapture(e.pointerId);
        if (S.drawing && !stillCaptured) {
            if ((S.tool === "brush" || S.tool === "eraser" || S.tool === "mask") && !S.regionMode) {
                // U3. The exact final endpoint reaches the alpha map before the
                // Canvas commits it. Ordering matters: after `commitStroke` the
                // alpha map is gone.
                const _v2 = window.StudioBrushV2Adapter;
                if (_v2 && _v2.isActive()) _v2.finish(S, e, (cx, cy) => C.screenToDoc(cx, cy));
                C.commitStroke();
            }
            if (S.tool === "liquify") S._liquifySnapshot = null;
            S.smudgeBuffer = null;
            C.clearStrokeUndo();
            // Notify Live Painting of canvas change
            if (window.Live && Live.active) Live.onCanvasChanged();
        }
        if (S.selection.dragging && !stillCaptured) _abandonSelectionDrag();
        if (!stillCaptured) { S.drawing = false; _endWebGLLiveFallback(); }
        // The cursor preview follows the pointer out either way: a brush ring
        // hanging at the last position inside the Canvas is a lie about where
        // the pointer is.
        C.cursorPos = { x: -1, y: -1 };
        _redraw();
    });

    // Pointercancel + window blur: belt-and-suspenders for WebGL live
    // fallback. The pointerup / pointerleave handlers above already end
    // the fallback in normal flows, but if the OS interrupts a drag
    // (window switch, tablet driver hiccup, dialog popup mid-stroke) we
    // can otherwise stay stuck in Canvas 2D mode after the user expects
    // WebGL back. Calling end is a no-op when no fallback is active.
    // CT2. A cancelled stroke now leaves NOTHING.
    //
    // Both of these used to set `S.drawing = false` and stop. They released no
    // pointer capture, and they left the `saveUndo()` snapshot that
    // pointer-down had already pushed -- an undo entry standing for no change
    // on the brush, and for smudge, blur, pixelate, dodge, liquify and clone,
    // which paint STRAIGHT to the layer, real pixels with no commit behind
    // them. That is the half-committed state CT2 forbids in as many words.
    cv.addEventListener("pointercancel", e => {
        if (S.drawing && S.stroke.pointerId != null && e.pointerId !== S.stroke.pointerId) return;
        if (window.StudioInput && e) window.StudioInput.release(cv, e.pointerId);
        _brushResizing = null;
        if (S.selection.dragging) _abandonSelectionDrag();
        if (window.StudioBrushV2Adapter) window.StudioBrushV2Adapter.cancel();
        C.abortStroke();
        _endWebGLLiveFallback();
        C.cursorPos = { x: -1, y: -1 };
        _redraw();
        renderHistoryPanel();
    });
    cv.addEventListener("lostpointercapture", e => {
        if (S.drawing && e.pointerId === S.stroke.pointerId) {
            C.abortStroke(); _redraw(); renderHistoryPanel();
        }
    });
    window.addEventListener("blur", () => {
        _spaceHeld = false; _zoomDrag.active = false; S.zoom.panning = false;
        // No pointerId to release here -- a blur is not a pointer event -- but
        // the stroke still has to be rolled back rather than abandoned.
        _brushResizing = null;
        if (S.selection.dragging) _abandonSelectionDrag();
        if (window.StudioBrushV2Adapter) window.StudioBrushV2Adapter.cancel();
        C.abortStroke();
        _endWebGLLiveFallback();
        _redraw();
        renderHistoryPanel();
    });

    // Drag-and-drop: handled by app.js on .canvas-area (resizes canvas,
    // reads PNG metadata, updates params). Do NOT handle here — the old
    // handler scaled to current canvas size without resizing.
}

// ========================================================================
// SELECTION FINALIZATION
// ========================================================================
/** CT4: Feather / Grow / Shrink the selection by a number of pixels, one undo
 *  step. Feather is the same Gaussian as a mask's Feather; Grow and Shrink the
 *  same as a mask's Grow. */
function _adjustSelection(kind) {
    const label = { feather: "Feather", grow: "Grow", shrink: "Shrink" }[kind];
    const ans = prompt(label + " the selection by how many pixels?", kind === "feather" ? "8" : "4");
    if (ans === null) return;
    const px = Math.round(Number(ans));
    if (!(px >= 1 && px <= 500)) {
        if (window.showToast) showToast("Enter a whole number of pixels from 1 to 500.", "error");
        return;
    }
    C.selectionStep("Select: " + label + " " + px + " px",
        () => kind === "feather" ? C.featherSelection(px) : C.growSelection(kind === "grow" ? px : -px));
    if (S.selection.active) startMarchingAnts(); else stopMarchingAnts();
    renderHistoryPanel(); _redraw();
}

/** CT4: a selection drag given up (pointer cancel, leave, window blur,
 *  Escape): the committed selection is exactly what it was, and no step.
 *  A crop box is simply dropped. */
function _abandonSelectionDrag() {
    S.selection.dragging = false; S.selection.lassoPoints = null; S.selection.draft = null;
    if (S.tool !== "crop") C.cancelSelectionStep();
    if (S.selection.active) startMarchingAnts(); else stopMarchingAnts();
    _redraw(); renderHistoryPanel();
}

// CT4: every finalizer builds its shape's mask and hands it to
// `C.applySelection`, which owns the four modes, the bounds and the empty
// case. They used to combine inline and then overwrite the combined
// selection's bounds with the new shape's, and mark an emptied selection
// active.
function _selectionDone(any) {
    if (any) startMarchingAnts(); else stopMarchingAnts();
    _redraw();
}

function _finalizeMarquee() {
    const r = S.selection.draft;
    S.selection.draft = null;
    const mod = S._selModifier || "replace";
    if (!r || r.w < 2 || r.h < 2) { if (mod === "replace") C.selectionClear(); _selectionDone(S.selection.active); return; }
    const x0 = Math.max(0, Math.round(r.x)), y0 = Math.max(0, Math.round(r.y));
    const x1 = Math.min(S.W, Math.round(r.x + r.w)), y1 = Math.min(S.H, Math.round(r.y + r.h));
    const newMask = new Uint8Array(S.W * S.H);
    for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) newMask[py * S.W + px] = 255;
    _selectionDone(C.applySelection(newMask, mod, { rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } }));
}

function _finalizeEllipse() {
    const r = S.selection.draft;
    S.selection.draft = null;
    const mod = S._selModifier || "replace";
    if (!r || Math.abs(r.w) < 2 || Math.abs(r.h) < 2) { if (mod === "replace") C.selectionClear(); _selectionDone(S.selection.active); return; }
    let x0 = r.x, y0 = r.y, w = r.w, h = r.h;
    if (w < 0) { x0 += w; w = -w; } if (h < 0) { y0 += h; h = -h; }
    x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
    const x1 = Math.min(S.W, Math.round(x0 + w)), y1 = Math.min(S.H, Math.round(y0 + h));
    const cx = x0 + (x1 - x0) / 2, cy = y0 + (y1 - y0) / 2;
    const rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    const newMask = new Uint8Array(S.W * S.H);
    for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
        const dx = (px - cx) / rx, dy = (py - cy) / ry;
        if (dx * dx + dy * dy <= 1) newMask[py * S.W + px] = 255;
    }
    _selectionDone(C.applySelection(newMask, mod, { ellipse: true, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } }));
}

/** A closed polygon (lasso, polygon, magnetic) into the selection. */
function _applyPolygon(pts, mod) {
    const newMask = new Uint8Array(S.W * S.H);
    C.fillPolygonMask(pts, newMask, S.W, S.H);
    return C.applySelection(newMask, mod, { contour: pts });
}

function _finalizeLasso() {
    const pts = S.selection.lassoPoints;
    const mod = S._selModifier || "replace";
    S.selection.lassoPoints = null;
    if (!pts || pts.length < 3) { if (mod === "replace") C.selectionClear(); _selectionDone(S.selection.active); return; }
    const simplified = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
        if (Math.hypot(pts[i].x - simplified[simplified.length - 1].x, pts[i].y - simplified[simplified.length - 1].y) >= 2)
            simplified.push(pts[i]);
    }
    if (simplified.length < 3) { if (mod === "replace") C.selectionClear(); _selectionDone(S.selection.active); return; }
    _selectionDone(_applyPolygon(simplified, mod));
}

function _finishPolyLasso(e) {
    const pts = S._polyPoints;
    S._polyPoints = null;
    if (!pts || pts.length < 3) { _redraw(); return; }
    _selectionDone(_applyPolygon(pts, getSelModifier(e)));
}

function _finishMagLasso(e) {
    if (!S._magAnchors || S._magAnchors.length < 2) { _clearMagLasso(); _redraw(); return; }
    // Add closing path from last anchor to first
    const last = S._magAnchors[S._magAnchors.length - 1];
    const first = S._magAnchors[0];
    if (S._magEdgeMap) {
        const closePath = C.magneticPath(S._magEdgeMap, S.W, S.H, last.x, last.y, first.x, first.y, 40);
        S._magPaths.push(closePath);
    }
    // Collect all path points into one polygon
    const allPts = [];
    for (const path of S._magPaths) {
        // Paths are end→start, so reverse them
        for (let i = path.length - 1; i >= 0; i--) allPts.push(path[i]);
    }
    if (allPts.length < 3) { _clearMagLasso(); _redraw(); return; }
    // Simplify — remove points closer than 1px apart
    const simplified = [allPts[0]];
    for (let i = 1; i < allPts.length; i++) {
        if (Math.hypot(allPts[i].x - simplified[simplified.length - 1].x, allPts[i].y - simplified[simplified.length - 1].y) >= 1)
            simplified.push(allPts[i]);
    }
    if (simplified.length < 3) { _clearMagLasso(); _redraw(); return; }
    _clearMagLasso();
    _selectionDone(_applyPolygon(simplified, getSelModifier(e)));
}

function _clearMagLasso() {
    S._magAnchors = null; S._magPaths = null; S._magEdgeMap = null;
    S._magLivePath = null; S._magLastPreview = 0;
}

async function _finalizeCrop() {
    // CT4: the crop box is a draft; the selection's own bounds are left alone.
    const r = S.selection.draft;
    S.selection.draft = null;
    if (!r || r.w < 8 || r.h < 8) { _redraw(); return; }
    const cx = Math.max(0, Math.round(r.x)), cy = Math.max(0, Math.round(r.y));
    const cw = Math.min(S.W - cx, Math.round(r.w)), ch = Math.min(S.H - cy, Math.round(r.h));
    if (cw < 8 || ch < 8) { _redraw(); return; }
    if (!(await studioConfirm(_i18n("canvas.crop.confirm", "Crop to {w}×{h}?", { w: cw, h: ch }),
        { confirm: _i18n("dialog.crop", "Crop") }))) { _redraw(); return; }
    C.saveStructuralUndo("Crop");
    // Extract crop from each layer
    const croppedLayers = S.layers.map(L => {
        if (!L.canvas) return null;
        const tc = document.createElement("canvas"); tc.width = cw; tc.height = ch;
        tc.getContext("2d", { colorSpace: "srgb" }).drawImage(L.canvas, cx, cy, cw, ch, 0, 0, cw, ch);
        return tc;
    });
    const croppedMask = document.createElement("canvas"); croppedMask.width = cw; croppedMask.height = ch;
    croppedMask.getContext("2d", { colorSpace: "srgb" }).drawImage(S.mask.canvas, cx, cy, cw, ch, 0, 0, cw, ch);
    S.W = cw; S.H = ch;
    S.stroke.canvas.width = cw; S.stroke.canvas.height = ch;
    S.mask.canvas.width = cw; S.mask.canvas.height = ch; S.mask.ctx = S.mask.canvas.getContext("2d", { colorSpace: "srgb" });
    S.mask.ctx.drawImage(croppedMask, 0, 0);
    // M1. The named masks crop with the picture, as the Inpaint mask does.
    for (const m of S.masks) {
        const tc = document.createElement("canvas"); tc.width = cw; tc.height = ch;
        tc.getContext("2d", { colorSpace: "srgb" }).drawImage(m.canvas, cx, cy, cw, ch, 0, 0, cw, ch);
        m.canvas.width = cw; m.canvas.height = ch;
        m.ctx = m.canvas.getContext("2d", { colorSpace: "srgb" });
        m.ctx.drawImage(tc, 0, 0);
    }
    for (let i = 0; i < S.layers.length; i++) {
        if (!S.layers[i].canvas) continue;
        S.layers[i].canvas.width = cw; S.layers[i].canvas.height = ch;
        S.layers[i].ctx = S.layers[i].canvas.getContext("2d", { colorSpace: "srgb" });
        if (croppedLayers[i]) S.layers[i].ctx.drawImage(croppedLayers[i], 0, 0);
    }
    // M2. Each layer's picture moved by the crop's corner.
    C.followLayerSources([1, 0, 0, 1, -cx, -cy]);
    // The selection was the old document's size; a crop clears it in passing,
    // as a resize does (not a step: S6).
    C.selectionClear(); stopMarchingAnts();
    // Update width/height params so gen uses correct dimensions
    const wEl = document.getElementById("paramWidth");
    const hEl = document.getElementById("paramHeight");
    if (wEl) wEl.value = cw;
    if (hEl) hEl.value = ch;
    syncCanvasToViewport(); C.zoomFit(); updateStatus(); renderLayerPanel(); renderHistoryPanel(); _redraw();
}


// Point-in-quad test for perspective grid (uses cross products)
function _pointInGrid(grid, px, py) {
    if (!grid || grid.length < 2 || grid[0].length < 2) return false;
    const tl = grid[0][0], tr = grid[0][grid[0].length - 1];
    const bl = grid[grid.length - 1][0], br = grid[grid.length - 1][grid[0].length - 1];
    // Check if point is on the same side of all 4 edges
    const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const d1 = cross(tl.x, tl.y, tr.x, tr.y, px, py);
    const d2 = cross(tr.x, tr.y, br.x, br.y, px, py);
    const d3 = cross(br.x, br.y, bl.x, bl.y, px, py);
    const d4 = cross(bl.x, bl.y, tl.x, tl.y, px, py);
    const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0) || (d4 < 0);
    const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0) || (d4 > 0);
    return !(hasNeg && hasPos);
}

// Rotation-aware cursor for transform handles
const _RESIZE_CURSORS = ["n-resize", "ne-resize", "e-resize", "se-resize", "s-resize", "sw-resize", "w-resize", "nw-resize"];
const _HANDLE_ANGLES = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
function _transformCursor(hit, rotation, skewMode) {
    if (!hit) return "default";
    if (hit === "rotate") return "grab";
    if (hit === "move") return "move";
    const isEdge = hit === "n" || hit === "s" || hit === "e" || hit === "w";
    if (skewMode && isEdge) {
        // Skew cursors: horizontal shear for n/s, vertical for e/w
        return (hit === "n" || hit === "s") ? "ew-resize" : "ns-resize";
    }
    // Map handle to base angle, add rotation, snap to nearest 45°
    const base = _HANDLE_ANGLES[hit] ?? 0;
    const deg = ((base + rotation * 180 / Math.PI) % 360 + 360) % 360;
    const idx = Math.round(deg / 45) % 8;
    return _RESIZE_CURSORS[idx];
}

function _togglePerspective() {
    if (!S.transform.active) return;
    S.transform.perspective = !S.transform.perspective;
    if (S.transform.perspective) {
        const b = S.transform.bounds;
        S.transform.grid = C.gridFromRect(b, 1, 1);
        S.transform.skewMode = false; S.transform.skewX = 0; S.transform.skewY = 0;
        S.transform.rotation = 0;
        S.transform.flipH = false; S.transform.flipV = false;
        S.transform.warp = false; S.transform.warpGrid = null; S.transform.warpOrigGrid = null;
        document.getElementById("tfSkewBtn")?.classList.remove("active");
        document.getElementById("tfWarpBtn")?.classList.remove("active");
        _updateWarpSubOpts();
    } else {
        const grid = S.transform.grid;
        if (grid) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const row of grid) for (const pt of row) {
                if (pt.x < minX) minX = pt.x; if (pt.y < minY) minY = pt.y;
                if (pt.x > maxX) maxX = pt.x; if (pt.y > maxY) maxY = pt.y;
            }
            S.transform.bounds = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
        }
        S.transform.grid = null;
    }
    document.getElementById("tfPerspBtn")?.classList.toggle("active", S.transform.perspective);
    if (window.showToast) showToast("Perspective " + (S.transform.perspective ? "ON" : "OFF"), "info");
    _redraw();
}

function _toggleWarp() {
    if (!S.transform.active) return;
    S.transform.warp = !S.transform.warp;
    if (S.transform.warp) {
        const b = S.transform.bounds;
        const d = S.transform.warpDensity || 3;
        S.transform.warpOrigGrid = C.gridFromRect(b, d, d);
        S.transform.warpGrid = C.gridFromRect(b, d, d);
        S.transform.perspective = false; S.transform.grid = null;
        S.transform.skewMode = false; S.transform.skewX = 0; S.transform.skewY = 0;
        S.transform.rotation = 0;
        S.transform.flipH = false; S.transform.flipV = false;
        document.getElementById("tfSkewBtn")?.classList.remove("active");
        document.getElementById("tfPerspBtn")?.classList.remove("active");
    } else {
        S.transform.warpGrid = null; S.transform.warpOrigGrid = null;
    }
    document.getElementById("tfWarpBtn")?.classList.toggle("active", S.transform.warp);
    _updateWarpSubOpts();
    if (window.showToast) showToast("Warp " + (S.transform.warp ? "ON" : "OFF"), "info");
    _redraw();
}

function _updateWarpSubOpts() {
    const el = document.getElementById("tfWarpOpts");
    if (el) el.style.display = S.transform.warp ? "flex" : "none";
}

function _rebuildWarpGrid() {
    if (!S.transform.active || !S.transform.warp) return;
    const b = S.transform.bounds;
    const d = S.transform.warpDensity || 3;
    S.transform.warpOrigGrid = C.gridFromRect(b, d, d);
    S.transform.warpGrid = C.gridFromRect(b, d, d);
    _redraw();
}

// Smart layer rotation. Hybrid path:
//   - If the rotated content fits inside the canvas, apply the
//     rotation in place (no scaling, no overflow). Lossless for
//     90°/180°.
//   - If the rotated content's bbox exceeds the canvas, instead of
//     destructively scaling the result down, we set up a Transform
//     operation with the pre-rotated content and a bounds rect that
//     extends past the canvas. The user can pan/scale via the
//     existing Transform handles, then commit (Enter / switch tool /
//     click outside).
//
// Behaviour is identical regardless of entry point (Transform tool's
// options bar, the layer-row context menu, or a keyboard shortcut).
function smartRotate(angleRad) {
    const L = C.activeLayer();
    if (!L || L.type === "adjustment") return;
    const bounds = C.getLayerContentBounds(L);
    if (!bounds) {
        if (window.showToast) showToast("Nothing to rotate on this layer", "info");
        return;
    }

    const w = S.W, h = S.H;
    const bw = bounds.w, bh = bounds.h;
    const cosA = Math.abs(Math.cos(angleRad));
    const sinA = Math.abs(Math.sin(angleRad));
    const newW = bw * cosA + bh * sinA;
    const newH = bw * sinA + bh * cosA;
    const fits = (newW <= w + 0.5) && (newH <= h + 0.5);

    if (fits) {
        // In-place rotation via canvas-core. Snap 90°/180° to the
        // dedicated lossless paths; arbitrary angles use the bilinear
        // path. The angleRad is already aligned at the cardinal cases.
        const eps = 1e-4;
        if (Math.abs(angleRad - Math.PI / 2) < eps) C.rotateLayer90CW();
        else if (Math.abs(angleRad + Math.PI / 2) < eps) C.rotateLayer90CCW();
        else if (Math.abs(angleRad - Math.PI) < eps || Math.abs(angleRad + Math.PI) < eps) C.rotateLayer180();
        else C.rotateLayerArbitrary(angleRad * 180 / Math.PI);
        renderLayerPanel();
        _redraw();
        return;
    }

    // Overflowing rotation — engage Transform mode. If a transform
    // is already active we commit it first so the rotation lands on
    // a clean state.
    if (S.transform.active) { _commitTransform(); }

    // Snapshot the content bbox, pre-rotate into a canvas sized to
    // the rotated bbox (so the floating content survives at full
    // resolution), and place it centered on the document. The
    // Transform tool takes over for positioning / scaling / final
    // commit.
    C.saveStructuralUndo("Rotate Layer (free)");

    // Snapshot the source content
    const snap = document.createElement("canvas");
    snap.width = bw; snap.height = bh;
    snap.getContext("2d", { colorSpace: "srgb" }).drawImage(L.canvas, bounds.x, bounds.y, bw, bh, 0, 0, bw, bh);

    // Bake the rotation into a canvas of post-rotation dimensions
    const tcW = Math.ceil(newW), tcH = Math.ceil(newH);
    const tc = document.createElement("canvas");
    tc.width = tcW; tc.height = tcH;
    const tctx = tc.getContext("2d", { colorSpace: "srgb" });
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = "high";
    tctx.translate(tcW / 2, tcH / 2);
    tctx.rotate(angleRad);
    tctx.drawImage(snap, -bw / 2, -bh / 2);

    // Capture the original layer pixels so Escape restores cleanly,
    // then clear the source bbox in the layer (the floating content
    // takes over the visual representation until commit).
    const originalData = L.ctx.getImageData(0, 0, S.W, S.H);
    L.ctx.clearRect(bounds.x, bounds.y, bw, bh);

    // Center the rotated content on the original bbox center.
    const cx = bounds.x + bw / 2;
    const cy = bounds.y + bh / 2;
    const newBounds = { x: cx - tcW / 2, y: cy - tcH / 2, w: tcW, h: tcH };

    S.transform = {
        active: true,
        bounds: { ...newBounds }, origBounds: { ...newBounds },
        originalData: originalData,
        layerIdx: S.activeLayerIdx,
        canvas: tc, ctx: tctx,
        dragMode: null, dragStart: null, origDragBounds: null,
        rotation: 0, flipH: false, flipV: false, aspectLock: false,
        skewX: 0, skewY: 0, skewMode: false,
        perspective: false, grid: null, dragGridPt: null,
        warp: false, warpGrid: null, warpOrigGrid: null,
        warpMode: "rigid", warpDensity: 3,
        // M2: document pixels -> the rotated floating canvas, as drawn above.
        sourcePre: C.mulAffine([1, 0, 0, 1, tcW / 2, tcH / 2],
            C.mulAffine([Math.cos(angleRad), Math.sin(angleRad), -Math.sin(angleRad), Math.cos(angleRad), 0, 0],
                        [1, 0, 0, 1, -bw / 2 - bounds.x, -bh / 2 - bounds.y])),
    };
    C.selectionClear(); stopMarchingAnts();

    // Switch to the Transform tool so handle drag / numeric inputs
    // are wired up. setTool will auto-commit any prior transform —
    // we just set ours after, so the order is fine.
    if (S.tool !== "transform") setTool("transform");
    if (window.showToast) showToast("Rotated past canvas — drag to position, Enter to commit", "info");
    renderLayerPanel();
    _redraw();
}

// Safe rotate entry point used by every UI surface (Transform options
// bar, layer-row context menu, keyboard shortcut). Routes the rotation
// to the right place depending on whether a Transform operation is
// already in progress.
//
// PR #160 follow-up: the option-bar buttons used to hit the in-place
// canvas-core rotate paths directly. When a Transform was active, the
// active layer's canvas had already been cleared inside the transform
// bounds (the floating preview lives in S.transform.canvas), so the
// rotate ran on a half-empty layer — clipping/cropping content and
// leaving the visible preview untouched. Routing through here keeps
// pre-commit edits non-destructive: rotation composes with the
// existing transform's rotation field instead.
function _safeRotateLayer(angleRad) {
    const L = C.activeLayer();
    if (!L || L.type === "adjustment") {
        if (window.showToast) showToast("Rotate is unavailable on this layer", "info");
        return;
    }
    if (S.transform.active) {
        // Perspective / warp grids don't compose meaningfully with a
        // post-hoc rotation — let the user disable the mode first
        // rather than silently losing their grid setup.
        if (S.transform.perspective || S.transform.warp) {
            if (window.showToast) showToast("Disable Perspective/Warp before rotating", "info");
            return;
        }
        S.transform.rotation = (S.transform.rotation || 0) + angleRad;
        _redraw();
        return;
    }
    smartRotate(angleRad);
}

// Safe flip entry point. Same routing logic as _safeRotateLayer:
// while a Transform is active, toggle the transform's flipH/flipV
// flag so the floating preview reflects the change; otherwise mutate
// the layer canvas in place via the canvas-core helpers.
function _safeFlipLayer(opts) {
    const horizontal = !!(opts && opts.horizontal);
    const vertical = !!(opts && opts.vertical);
    if (!horizontal && !vertical) return;

    const L = C.activeLayer();
    if (!L || L.type === "adjustment") {
        if (window.showToast) showToast("Flip is unavailable on this layer", "info");
        return;
    }
    if (S.transform.active) {
        if (S.transform.perspective || S.transform.warp) {
            if (window.showToast) showToast("Disable Perspective/Warp before flipping", "info");
            return;
        }
        if (horizontal) S.transform.flipH = !S.transform.flipH;
        if (vertical) S.transform.flipV = !S.transform.flipV;
        _redraw();
        return;
    }
    if (horizontal) C.flipLayerHorizontal();
    if (vertical) C.flipLayerVertical();
    renderLayerPanel();
    _redraw();
}

function _commitTransform() {
    if (!S.transform.active) return;
    const L = S.layers[S.transform.layerIdx];
    if (!L) { _resetTransformState(); return; }

    if (S.transform.warp && S.transform.warpGrid && S.transform.warpOrigGrid) {
        const b = S.transform.bounds;
        const srcRect = { x: 0, y: 0, w: S.transform.canvas.width, h: S.transform.canvas.height };
        const evalGrid = C.mlsEvalGrid(
            S.transform.warpOrigGrid, S.transform.warpGrid,
            b, 12, S.transform.warpMode || "rigid"
        );
        L.ctx.save();
        L.ctx.setTransform(1, 0, 0, 1, 0, 0);
        C.gridRender(L.ctx, S.transform.canvas, srcRect, evalGrid, 1, 1);
        L.ctx.restore();
    } else if (S.transform.perspective && S.transform.grid) {
        const srcRect = { x: 0, y: 0, w: S.transform.canvas.width, h: S.transform.canvas.height };
        L.ctx.save();
        L.ctx.setTransform(1, 0, 0, 1, 0, 0);
        C.gridRender(L.ctx, S.transform.canvas, srcRect, S.transform.grid, 3, 1);
        L.ctx.restore();
    } else {
        const b = S.transform.bounds, rot = S.transform.rotation || 0;
        const fh = S.transform.flipH, fv = S.transform.flipV;
        const skX = S.transform.skewX || 0, skY = S.transform.skewY || 0;
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        L.ctx.save();
        L.ctx.translate(cx, cy);
        L.ctx.rotate(rot);
        L.ctx.transform(1, skY, skX, 1, 0, 0);
        L.ctx.scale(fh ? -1 : 1, fv ? -1 : 1);
        L.ctx.drawImage(S.transform.canvas, -b.w / 2, -b.h / 2, b.w, b.h);
        L.ctx.restore();
    }
    // M2 (spec Q7). A picture on this layer moved with it: compose the same
    // affine the draw above applied, after the begin's document -> floating
    // canvas step. A warp, a perspective or a part of the layer cannot be
    // followed, and a word mask made later is warned about.
    if (L.source) {
        const pre = S.transform.sourcePre;
        if (!pre || S.transform.warp || S.transform.perspective) {
            C.followLayerSource(L, null);
        } else {
            const b = S.transform.bounds, rot = S.transform.rotation || 0;
            const tcw = S.transform.canvas.width, tch = S.transform.canvas.height;
            let post = [1, 0, 0, 1, b.x + b.w / 2, b.y + b.h / 2];
            post = C.mulAffine(post, [Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot), 0, 0]);
            post = C.mulAffine(post, [1, S.transform.skewY || 0, S.transform.skewX || 0, 1, 0, 0]);
            post = C.mulAffine(post, [S.transform.flipH ? -1 : 1, 0, 0, S.transform.flipV ? -1 : 1, 0, 0]);
            post = C.mulAffine(post, [b.w / tcw, 0, 0, b.h / tch, -b.w / 2, -b.h / 2]);
            C.followLayerSource(L, C.mulAffine(post, pre));
        }
    }
    // Bump the composite version so the cached composite buffer
    // (canvas-core's _compBufCache) and the WebGL preview texture both
    // refresh on the next redraw. saveStructuralUndo at transform
    // start bumped the version once (with the cleared bounds rect
    // baked in); without this second bump, the next composite would
    // serve that stale cache and the user would see the layer
    // disappear at commit time.
    C.markCompositeDirty();
    _resetTransformState();
}

function _resetTransformState() {
    S.transform.active = false; S.transform.canvas = null; S.transform.rotation = 0;
    S.transform.flipH = false; S.transform.flipV = false;
    S.transform.skewX = 0; S.transform.skewY = 0; S.transform.skewMode = false;
    S.transform.perspective = false; S.transform.grid = null; S.transform.dragGridPt = null;
    S.transform.warp = false; S.transform.warpGrid = null; S.transform.warpOrigGrid = null;
    document.getElementById("tfSkewBtn")?.classList.remove("active");
    document.getElementById("tfPerspBtn")?.classList.remove("active");
    document.getElementById("tfWarpBtn")?.classList.remove("active");
    _updateWarpSubOpts();
}

// Sync numeric inputs with current transform state
function _syncTransformInputs() {
    if (!S.transform.active) return;
    const tfX = document.getElementById("tfX");
    const tfY = document.getElementById("tfY");
    const tfW = document.getElementById("tfW");
    const tfH = document.getElementById("tfH");
    const tfR = document.getElementById("tfR");
    if (!tfX) return;
    // Perspective/warp mode — numeric fields don't apply
    if (S.transform.perspective || S.transform.warp) {
        tfX.value = ""; tfY.value = ""; tfW.value = ""; tfH.value = ""; tfR.value = "";
        tfX.disabled = true; tfY.disabled = true; tfW.disabled = true; tfH.disabled = true; tfR.disabled = true;
        return;
    }
    tfX.disabled = false; tfY.disabled = false; tfW.disabled = false; tfH.disabled = false; tfR.disabled = false;
    // Don't overwrite while user is typing
    if (document.activeElement === tfX || document.activeElement === tfY ||
        document.activeElement === tfW || document.activeElement === tfH ||
        document.activeElement === tfR) return;
    const b = S.transform.bounds;
    tfX.value = Math.round(b.x);
    tfY.value = Math.round(b.y);
    tfW.value = Math.round(b.w);
    tfH.value = Math.round(b.h);
    tfR.value = Math.round((S.transform.rotation || 0) * 180 / Math.PI * 10) / 10;
}

// ========================================================================
// COLOR UI — HSV Wheel + SV Square + History
// ========================================================================
let _hsv = { h: 0, s: 0, v: 100 };
let _hueDrag = false, _svDrag = false;

function updateColorUI() {
    const fg = document.getElementById("colorFg");
    if (fg) fg.style.background = S.color;
    const fgInner = document.getElementById("fgSwatchInner");
    if (fgInner) fgInner.style.background = S.color;
    const bgInner = document.getElementById("bgSwatchInner");
    if (bgInner) bgInner.style.background = S.bgColor;
    const bgEl = document.getElementById("colorBg");
    if (bgEl) bgEl.style.background = S.bgColor;
    const hex = document.getElementById("hexInput");
    if (hex) hex.value = S.color;
    _renderColorHistory();
}

function _updateHSVFromColor(hex) {
    const rgb = C.hexRgb(hex);
    const hsv = C.rgbToHsv(rgb.r, rgb.g, rgb.b);
    _hsv.h = hsv.h; _hsv.s = hsv.s; _hsv.v = hsv.v;
}

function _applyHSV() {
    const rgb = C.hsvToRgb(_hsv.h, _hsv.s, _hsv.v);
    S.color = C.rgbHex(rgb.r, rgb.g, rgb.b);
    updateColorUI();
}

function _drawHueWheel() {
    const c = document.getElementById("hsvWheel"); if (!c) return;
    const ctx = c.getContext("2d", { colorSpace: "srgb" }), cx = 80, cy = 80, ro = 75, ri = 52;
    ctx.clearRect(0, 0, 160, 160);
    for (let a = 0; a < 360; a++) {
        const r1 = a * Math.PI / 180, r2 = (a + 2) * Math.PI / 180;
        ctx.beginPath(); ctx.arc(cx, cy, ro, r1, r2); ctx.arc(cx, cy, ri, r2, r1, true); ctx.closePath();
        ctx.fillStyle = `hsl(${a},100%,50%)`; ctx.fill();
    }
    // Indicator
    const ia = _hsv.h * Math.PI / 180, ir = (ro + ri) / 2;
    ctx.beginPath(); ctx.arc(cx + Math.cos(ia) * ir, cy + Math.sin(ia) * ir, 5, 0, Math.PI * 2);
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = "#000"; ctx.lineWidth = 1; ctx.stroke();
}

function _drawSVSquare() {
    const c = document.getElementById("hsvSV"); if (!c) return;
    const ctx = c.getContext("2d", { colorSpace: "srgb" }), w = 128, h = 128;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const s_val = x / w * 100, v_val = (1 - y / h) * 100;
        const rgb = C.hsvToRgb(_hsv.h, s_val, v_val);
        const i = (y * w + x) * 4;
        img.data[i] = rgb.r; img.data[i + 1] = rgb.g; img.data[i + 2] = rgb.b; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    // Indicator
    const ix = _hsv.s / 100 * w, iy = (1 - _hsv.v / 100) * h;
    ctx.beginPath(); ctx.arc(ix, iy, 5, 0, Math.PI * 2);
    ctx.strokeStyle = _hsv.v > 50 ? "#000" : "#fff"; ctx.lineWidth = 2; ctx.stroke();
}

function _renderColorHistory() {
    const el = document.getElementById("colorHistory"); if (!el) return;
    el.innerHTML = "";
    for (const col of S.colorHistory) {
        const sw = document.createElement("div");
        sw.style.cssText = `width:14px;height:14px;border-radius:2px;cursor:pointer;border:1px solid #555;background:${col};`;
        sw.addEventListener("click", () => {
            S.color = col; _updateHSVFromColor(col); _applyHSV();
            _drawHueWheel(); _drawSVSquare();
        });
        el.appendChild(sw);
    }
}

function bindColorPicker() {
    const popup = document.getElementById("hsvPopup");
    const swatch = document.getElementById("colorSwatch");
    if (!popup || !swatch) return;

    // Toggle popup on swatch click
    swatch.addEventListener("click", e => {
        e.stopPropagation();
        if (popup.style.display !== "none") { popup.style.display = "none"; return; }
        _updateHSVFromColor(S.color);
        popup.style.display = "";
        // Position: center in viewport, clamped to screen bounds
        const r = swatch.getBoundingClientRect();
        const pw = 340, ph = 220; // approximate popup dimensions
        let left = r.right + 8;
        let top = r.top - 20;
        // Clamp to viewport
        if (left + pw > window.innerWidth - 10) left = Math.max(10, window.innerWidth - pw - 10);
        if (top + ph > window.innerHeight - 10) top = Math.max(10, window.innerHeight - ph - 10);
        if (top < 10) top = 10;
        popup.style.left = left + "px";
        popup.style.top = top + "px";
        _drawHueWheel(); _drawSVSquare(); _renderColorHistory();
    });

    // Close on click outside
    document.addEventListener("click", e => {
        if (popup.style.display === "none") return;
        if (!popup.contains(e.target) && !swatch.contains(e.target)) popup.style.display = "none";
    });

    // Block context menu inside popup
    popup.addEventListener("contextmenu", e => e.preventDefault());

    // Hue wheel drag
    const hc = document.getElementById("hsvWheel");
    const CX = 80, CY = 80, RO = 75, RI = 52;
    if (hc) {
        hc.addEventListener("pointerdown", e => {
            const r = hc.getBoundingClientRect();
            const mx = e.clientX - r.left - CX, my = e.clientY - r.top - CY;
            const dist = Math.sqrt(mx * mx + my * my);
            if (dist >= RI - 8 && dist <= RO + 5) {
                _hueDrag = true;
                _hsv.h = (Math.atan2(my, mx) * 180 / Math.PI + 360) % 360;
                _applyHSV(); _drawHueWheel(); _drawSVSquare();
                _capture(hc, e.pointerId);
                e.preventDefault(); e.stopPropagation();
            }
        });
        hc.addEventListener("pointermove", e => {
            if (!_hueDrag) return;
            const r = hc.getBoundingClientRect();
            _hsv.h = (Math.atan2(e.clientY - r.top - CY, e.clientX - r.left - CX) * 180 / Math.PI + 360) % 360;
            _applyHSV(); _drawHueWheel(); _drawSVSquare();
        });
        hc.addEventListener("pointerup", () => { _hueDrag = false; });
    }

    // SV square drag
    const sc = document.getElementById("hsvSV");
    if (sc) {
        sc.addEventListener("pointerdown", e => {
            _svDrag = true;
            const r = sc.getBoundingClientRect();
            _hsv.s = Math.max(0, Math.min(100, (e.clientX - r.left) / 128 * 100));
            _hsv.v = Math.max(0, Math.min(100, (1 - (e.clientY - r.top) / 128) * 100));
            _applyHSV(); _drawSVSquare();
            _capture(sc, e.pointerId);
            e.preventDefault(); e.stopPropagation();
        });
        sc.addEventListener("pointermove", e => {
            if (!_svDrag) return;
            const r = sc.getBoundingClientRect();
            _hsv.s = Math.max(0, Math.min(100, (e.clientX - r.left) / 128 * 100));
            _hsv.v = Math.max(0, Math.min(100, (1 - (e.clientY - r.top) / 128) * 100));
            _applyHSV(); _drawSVSquare();
        });
        sc.addEventListener("pointerup", () => { _svDrag = false; C.addColor(S.color); _renderColorHistory(); });
    }

    // Hex input
    document.getElementById("hexInput")?.addEventListener("change", e => {
        let v = e.target.value.trim();
        if (!v.startsWith("#")) v = "#" + v;
        if (/^#[0-9a-fA-F]{6}$/.test(v)) {
            S.color = v.toLowerCase(); _updateHSVFromColor(S.color);
            _applyHSV(); _drawHueWheel(); _drawSVSquare(); C.addColor(S.color);
        }
    });

    // FG/BG swap
    document.getElementById("fgBgSwap")?.addEventListener("click", () => {
        const tmp = S.color; S.color = S.bgColor; S.bgColor = tmp;
        _updateHSVFromColor(S.color); _applyHSV(); _drawHueWheel(); _drawSVSquare();
    });
}

// ========================================================================
// SAVE / EXPORT
// ========================================================================
async function saveFlattened(ext, mime, applyWm) {
    // Map extensions to format names the API expects
    const fmtMap = { png: "png", jpg: "jpeg", webp: "webp" };
    await _ctxSaveCanvas(fmtMap[ext] || "png", applyWm);
}

// Cached sRGB ICC profile bytes — fetched lazily on the first PSD export
// and reused thereafter so the user doesn't pay the round-trip on every
// save. Same profile that the Python save path embeds in PNG/JPEG/WebP.
let _srgbIccBytes = null;
async function _loadSrgbIcc() {
    if (_srgbIccBytes) return _srgbIccBytes;
    try {
        const r = await fetch("/studio/srgb-icc", { cache: "force-cache" });
        if (!r.ok) return null;
        _srgbIccBytes = new Uint8Array(await r.arrayBuffer());
        return _srgbIccBytes;
    } catch (e) {
        console.warn("[StudioUI] sRGB ICC fetch failed:", e);
        return null;
    }
}

async function savePSD() {
    if (!window.agPsd) { alert("PSD library not loaded"); return; }
    // Initialize ag-psd for browser canvas
    window.agPsd.initializeCanvas(
        (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; },
        (w, h) => new ImageData(w, h)
    );
    const iccBytes = await _loadSrgbIcc();
    const children = [];
    for (let i = 0; i < S.layers.length; i++) {
        const L = S.layers[i];
        if (L.type === "adjustment") {
            const meta = JSON.stringify({ t: L.adjustType, p: L.adjustParams });
            const placeholder = document.createElement("canvas"); placeholder.width = S.W; placeholder.height = S.H;
            children.push({
                name: "⚙ " + L.name + " |ADJ|" + meta, canvas: placeholder,
                hidden: !L.visible, opacity: L.opacity != null ? L.opacity : 1,
                blendMode: C._blendToPS[L.blendMode] || "normal"
            });
            continue;
        }
        children.push({
            name: L.name || ("Layer " + (i + 1)), canvas: L.canvas,
            hidden: !L.visible, opacity: L.opacity != null ? L.opacity : 1,
            blendMode: C._blendToPS[L.blendMode] || "normal"
        });
    }

    // If Develop is active, prepend a flattened "(Develop)" composite layer
    // at the top so the PSD opens looking like the in-app preview. Original
    // layers remain editable below; users can hide/delete this layer in PS.
    const dp = S.developParams;
    if (dp && dp.enabled && C._applyDevelop && window.StudioDevelop) {
        const devCanvas = document.createElement("canvas");
        devCanvas.width = S.W; devCanvas.height = S.H;
        const dx = devCanvas.getContext("2d", { colorSpace: "srgb" });
        dx.fillStyle = "#ffffff"; dx.fillRect(0, 0, S.W, S.H);
        for (const L of S.layers) {
            if (!L.visible) continue;
            if (L.type === "adjustment") { C._applyAdjustment(dx, S.W, S.H, L); continue; }
            dx.globalCompositeOperation = L.blendMode || "source-over";
            dx.globalAlpha = L.opacity;
            dx.drawImage(L.canvas, 0, 0);
        }
        dx.globalCompositeOperation = "source-over"; dx.globalAlpha = 1;
        C._applyDevelop(dx, S.W, S.H, dp);
        children.push({
            name: "(Develop)", canvas: devCanvas,
            hidden: false, opacity: 1, blendMode: "normal"
        });
    }

    // S7: the named masks, as layer masks in a "Masks" group at the top.
    const maskGroup = C.masksToPsdGroup();
    if (maskGroup) children.push(maskGroup);

    // BE10. TOLD, NOT DISCOVERED. The grain is already in the layer pixels, so
    // the appearance travels. The paper SETTING does not -- a PSD has nowhere
    // to put it, the same reason Studio's adjustment layers travel as a name
    // tag. An owner who reopens this file elsewhere and paints will get a
    // smooth surface, and the honest moment to say so is now.
    if (S.paper && S.paper.texture && S.paper.texture !== "none"
        && (S.paper.depth || 0) !== 0 && window.showToast) {
        showToast("PSD keeps the paper you already painted. The paper setting "
            + "itself does not travel in a PSD; new strokes there will be smooth.",
            "info");
    }

    const psd = { width: S.W, height: S.H, children: children };
    if (iccBytes) {
        // ag-psd embeds image resources (incl. ICC profile) when the
        // imageResources.iccProfile field is set on the root PSD object.
        psd.imageResources = Object.assign({}, psd.imageResources, { iccProfile: iccBytes });
    }
    const buf = window.agPsd.writePsd(psd);
    const blob = new Blob([buf], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // NM2. The document's name, like every other save of it.
    const psdName = (window.StudioDocs?.activeDoc?.name || "").trim().replace(/[\\/:*?"<>|]/g, "_");
    a.download = (psdName || `studio_${S.W}x${S.H}`) + ".psd";
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
    console.log("[StudioUI] PSD saved:", a.download);
}

/**
 * Open a .psd as a Studio document, layers intact.
 *
 * The other half of `savePSD`, which has always been able to write one. It
 * built the file, ag-psd wrote it, and nothing could read it back -- Studio
 * could export a layered project and not open its own export. `readPsd` was
 * already in the bundle; it had no caller.
 *
 * Structural undo FIRST, so this is one Ctrl+Z. Opening a PSD replaces the
 * whole document -- size, layers, active index -- and a replacement the owner
 * cannot take back is worse than one they never made.
 *
 * WHAT IT DOES NOT DO, and says so rather than pretending:
 *
 *   layer groups     PSD folders are flattened away by taking only children
 *                    that carry pixels. Studio has no group concept, so
 *                    inventing one here would be a second layer model.
 *   effects/masks    layer styles, vector masks and clipping are not read,
 *                    nor a layer mask on a layer with pixels. Studio's named
 *                    masks ARE read (S7): `savePSD` writes them as layer
 *                    masks in a "Masks" group, and they replace the
 *                    document's masks, as the rest of the document is replaced.
 *   adjustments      Studio WRITES its own adjustment layers as a name tag
 *                    (`⚙ name |ADJ|{json}`) and reads that tag back, so a
 *                    Studio-written PSD keeps them. Photoshop's own adjustment
 *                    layers are not interpreted -- they arrive as their
 *                    rasterised pixels, which is what ag-psd provides.
 */
async function openPSD(file) {
    if (!window.agPsd) {
        if (window.showToast) showToast("PSD support is not loaded.", "error");
        return false;
    }
    let doc;
    try {
        const buffer = await file.arrayBuffer();
        window.agPsd.initializeCanvas(
            (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; },
            (w, h) => new ImageData(w, h)
        );
        doc = window.agPsd.readPsd(buffer);
    } catch (error) {
        // Named, not swallowed. A file that will not parse is something the
        // owner can act on; a canvas that quietly does not change is not.
        console.error("[StudioUI] PSD read failed", error);
        if (window.showToast) {
            showToast("That PSD could not be read: "
                + (error && error.message ? error.message : "unknown format"),
                "error");
        }
        return false;
    }
    if (!doc || !doc.width || !doc.height) {
        if (window.showToast) showToast("That PSD has no canvas.", "error");
        return false;
    }

    // Only children with pixels. A PSD folder is a child with `children` of
    // its own and no canvas; taking its descendants flattens the tree, which
    // is honest for a product with no groups.
    const flat = [];
    const walk = (nodes) => {
        for (const node of nodes || []) {
            if (node.children && node.children.length) { walk(node.children); continue; }
            if (node.canvas) flat.push(node);
        }
    };
    walk(doc.children);
    if (!flat.length) {
        if (window.showToast) showToast("That PSD has no layers Studio can read.", "error");
        return false;
    }

    C.saveStructuralUndo("Open PSD");
    C.resizeCanvas(doc.width, doc.height);
    S.layers.length = 0;
    for (let i = 0; i < flat.length; i++) {
        const node = flat[i];
        let name = node.name || ("Layer " + (i + 1));
        let type = "paint";
        let adjust = null;
        // Studio's own adjustment layers travel as a name tag, because a PSD
        // has nowhere else to put them. Read back here so a Studio -> PSD ->
        // Studio round trip keeps them editable.
        const tag = name.indexOf("|ADJ|");
        if (tag >= 0) {
            try {
                adjust = JSON.parse(name.slice(tag + 5));
                name = name.slice(0, tag).replace(/^\u2699\s*/, "").trim();
                type = "adjustment";
            } catch (_) { adjust = null; }
        }
        const layer = C.makeLayer(name, type);
        if (type === "adjustment" && adjust) {
            layer.adjustType = adjust.t;
            layer.adjustParams = adjust.p;
        } else {
            layer.ctx.drawImage(node.canvas, node.left || 0, node.top || 0);
        }
        layer.visible = !node.hidden;
        layer.opacity = typeof node.opacity === "number" ? node.opacity : 1;
        layer.blendMode = C._blendFromPS
            ? (C._blendFromPS[node.blendMode] || "source-over")
            : "source-over";
        S.layers.push(layer);
    }
    S.activeLayerIdx = S.layers.length - 1;
    S.selection = { active: false, mask: null, rect: null, dragging: false };
    const maskCount = C.replaceMasksFromPsd(C.masksFromPsd(doc));
    C.markCompositeDirty && C.markCompositeDirty();
    C.composite();
    syncCanvasToViewport();
    C.zoomFit();
    renderLayerPanel(); renderMaskPanel(); renderHistoryPanel(); updateStatus(); _updateMaskToggleUI(); _redraw();
    if (window.showToast) {
        showToast(`Opened ${flat.length} layer${flat.length === 1 ? "" : "s"} `
            + (maskCount ? `and ${maskCount} mask${maskCount === 1 ? "" : "s"} ` : "")
            + `at ${doc.width}\u00d7${doc.height}`, "success");
    }
    return true;
}

function showSaveMenu(anchor) {
    let menu = document.getElementById("saveMenu");
    if (menu) { menu.remove(); return; }
    menu = document.createElement("div");
    menu.id = "saveMenu";
    menu.style.cssText = "position:fixed;z-index:200;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:4px;box-shadow:0 4px 16px rgba(0,0,0,0.5);display:flex;flex-direction:column;gap:2px;";
    // Export-time watermarking: when a watermark is configured and the
    // apply mode is "export" (the default), the menu carries a pre-checked
    // per-export opt-out. Legacy generation-time mode stamps during
    // generation instead, so no checkbox shows. PSD (layered project
    // export) is never stamped.
    const St = window.State;
    const wmAvailable = !!(St?.watermarkEnable && (St.watermarkName || "").trim()
        && (St.watermarkApplyMode || "export") === "export");
    let wmCheckbox = null;
    const wmChecked = () => wmCheckbox ? wmCheckbox.checked : undefined;
    const items = [
        { label: _i18n("ctx.savePng", "Save as PNG"), fn: () => saveFlattened("png", "image/png", wmChecked()) },
        { label: _i18n("ctx.saveJpeg", "Save as JPEG"), fn: () => saveFlattened("jpg", "image/jpeg", wmChecked()) },
        { label: _i18n("ctx.saveWebp", "Save as WebP"), fn: () => saveFlattened("webp", "image/webp", wmChecked()) },
        { label: _i18n("ctx.savePsd", "Save as PSD (layers)"), fn: () => savePSD() },
    ];
    for (const item of items) {
        const btn = document.createElement("button");
        btn.style.cssText = "padding:6px 14px;font-size:11px;text-align:left;background:none;border:none;color:var(--text-2);cursor:pointer;border-radius:4px;white-space:nowrap;font-family:var(--font);";
        btn.textContent = item.label;
        btn.addEventListener("mouseenter", () => btn.style.background = "var(--bg-raised)");
        btn.addEventListener("mouseleave", () => btn.style.background = "none");
        btn.addEventListener("click", () => { menu.remove(); item.fn(); });
        menu.appendChild(btn);
    }
    if (wmAvailable) {
        const row = document.createElement("label");
        row.style.cssText = "display:flex;align-items:center;gap:6px;padding:6px 14px;font-size:11px;color:var(--text-2);cursor:pointer;font-family:var(--font);border-top:1px solid var(--border-subtle);margin-top:2px;white-space:nowrap;";
        wmCheckbox = document.createElement("input");
        wmCheckbox.type = "checkbox";
        wmCheckbox.checked = true;
        wmCheckbox.style.margin = "0";
        const txt = document.createElement("span");
        txt.textContent = window.I18N?.t?.("canvas.export.applyWatermark", "Apply watermark") || "Apply watermark";
        row.appendChild(wmCheckbox);
        row.appendChild(txt);
        menu.appendChild(row);
    }
    const r = anchor.getBoundingClientRect();
    // Position above the button, clamped to viewport
    let left = r.left;
    let bottom = window.innerHeight - r.top + 4;
    // Clamp: don't let it go off the right edge
    const menuWidth = 160;
    if (left + menuWidth > window.innerWidth - 10) left = window.innerWidth - menuWidth - 10;
    if (left < 10) left = 10;
    // If it would go off the top, show below instead
    if (bottom > window.innerHeight - 40) {
        menu.style.top = (r.bottom + 4) + "px";
    } else {
        menu.style.bottom = bottom + "px";
    }
    menu.style.left = left + "px";
    document.body.appendChild(menu);
    setTimeout(() => document.addEventListener("click", function h(e) {
        if (!menu.contains(e.target) && e.target !== anchor) { menu.remove(); document.removeEventListener("click", h); }
    }), 50);
}

// ========================================================================
// TEXT TOOL OVERLAY
// ========================================================================
// SF1. The fonts installed on this PC. A page cannot list them (browsers hide
// the set), so Studio's server reads the font folders and serves each face by
// an opaque id. These nine are the list when the server finds nothing or the
// request fails, as they were the whole list before.
const _TEXT_FONT_FALLBACK = ["Arial", "Georgia", "Courier New", "Impact", "Verdana",
    "Times New Roman", "Comic Sans MS", "Trebuchet MS", "Playfair Display"];
const _TEXT_FONT_KEY = "studioTextFont";
let _textFontsRequest = null;          // Promise<Map<family, faces[]>>
const _textFontFaces = new Map();      // family -> Promise of its faces loading

// `fresh` asks the server again: it rescans when a font folder changed, so a
// font installed while Studio is open appears the next time the box opens.
function _textFonts(fresh) {
    if (!_textFontsRequest || fresh) {
        const base = (window.API && window.API.base) || "";
        _textFontsRequest = fetch(base + "/studio/fonts")
            .then(r => (r.ok ? r.json() : null))
            .then(reply => {
                const families = new Map();
                for (const row of (reply && Array.isArray(reply.families)) ? reply.families : []) {
                    if (row && typeof row.family === "string" && row.family) {
                        families.set(row.family, Array.isArray(row.faces) ? row.faces : []);
                    }
                }
                // Playfair Display ships with Studio (app.css), installed or not.
                if (families.size && !families.has("Playfair Display")) families.set("Playfair Display", []);
                if (!families.size) _textFontsRequest = null;   // ask again next time
                return families;
            })
            .catch(() => { _textFontsRequest = null; return new Map(); });
    }
    return _textFontsRequest;
}

// Register a family's served faces once, so the face that draws is the
// installed file itself rather than a browser fallback. A family with no
// served faces (a collection, or Playfair) is drawn by name, as before.
function _ensureTextFontFaces(family, faces) {
    if (!faces || !faces.length || typeof FontFace === "undefined") return Promise.resolve();
    if (!_textFontFaces.has(family)) {
        const base = (window.API && window.API.base) || "";
        const loading = faces.map(face => {
            try {
                const ff = new FontFace(family, `url("${base}/studio/font?id=${encodeURIComponent(face.id)}")`,
                    { weight: String(face.weight || "400"), style: face.style === "italic" ? "italic" : "normal" });
                document.fonts.add(ff);
                return ff.load().catch(() => null);
            } catch (_) { return Promise.resolve(null); }
        });
        _textFontFaces.set(family, Promise.all(loading));
    }
    return _textFontFaces.get(family);
}

function _fillTextFontSelect(select, families) {
    let saved = "";
    try { saved = localStorage.getItem(_TEXT_FONT_KEY) || ""; } catch (_) {}
    const names = families.size ? [...families.keys()] : _TEXT_FONT_FALLBACK;
    const current = select.value;
    select.textContent = "";
    for (const name of names) {
        const option = document.createElement("option");
        option.value = name; option.textContent = name;
        select.appendChild(option);
    }
    // The owner's own pick wins if they changed the menu before the list arrived.
    const want = select.dataset.touched && names.includes(current) ? current
        : names.includes(saved) ? saved : (names.includes("Arial") ? "Arial" : names[0]);
    if (want) select.value = want;
}

function _showTextOverlay(p, e) {
    // Remove existing overlay
    let overlay = document.getElementById("textOverlay");
    if (overlay) overlay.remove();

    overlay = document.createElement("div");
    overlay.id = "textOverlay";
    overlay.style.cssText = "position:absolute;z-index:200;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:10px;box-shadow:0 8px 24px rgba(0,0,0,0.5);display:flex;flex-direction:column;gap:6px;min-width:240px;";

    overlay.innerHTML = `
        <div style="display:flex;gap:4px;align-items:center;">
            <select id="textFont" style="flex:1;min-width:0;max-width:170px;background:var(--bg-raised);color:var(--text-1);border:1px solid var(--border);border-radius:4px;padding:3px 6px;font-size:11px;"></select>
            <input id="textSize" type="number" min="8" max="500" value="48" style="width:50px;background:var(--bg-raised);color:var(--text-1);border:1px solid var(--border);border-radius:4px;padding:3px 6px;font-size:11px;">
            <label style="font-size:10px;color:var(--text-3);display:flex;align-items:center;gap:2px;cursor:pointer;">
                <input id="textBold" type="checkbox"> <strong>B</strong>
            </label>
            <label style="font-size:10px;color:var(--text-3);display:flex;align-items:center;gap:2px;cursor:pointer;">
                <input id="textItalic" type="checkbox"> <em>I</em>
            </label>
        </div>
        <textarea id="textInput" rows="3" data-i18n-placeholder="canvas.text.placeholder" placeholder="${_i18n("canvas.text.placeholder", "Type text...")}" style="background:var(--bg-raised);color:var(--text-1);border:1px solid var(--border);border-radius:4px;padding:6px;font-size:14px;resize:vertical;min-width:200px;font-family:var(--font);"></textarea>
        <div style="display:flex;gap:4px;">
            <button id="textOk" style="flex:1;background:var(--accent);color:var(--on-accent);border:none;border-radius:4px;padding:5px 10px;cursor:pointer;font-size:11px;font-family:var(--font);">Place Text</button>
            <button id="textCancel" style="background:var(--bg-raised);color:var(--text-2);border:1px solid var(--border);border-radius:4px;padding:5px 10px;cursor:pointer;font-size:11px;font-family:var(--font);">Cancel</button>
        </div>`;

    // Append to viewport so position:absolute is relative to canvas area
    const vpEl = document.getElementById("studio-viewport") || document.body;
    vpEl.appendChild(overlay);

    // Position near click in viewport-relative coords, clamped to viewport
    const vpRect = vpEl.getBoundingClientRect();
    const screenX = p.x * S.zoom.scale + S.zoom.ox;
    const screenY = p.y * S.zoom.scale + S.zoom.oy;
    let left = Math.min(screenX, vpRect.width - 280);
    let top = Math.min(screenY, vpRect.height - 200);
    if (left < 10) left = 10; if (top < 10) top = 10;
    overlay.style.left = left + "px";
    overlay.style.top = top + "px";

    const textInput = document.getElementById("textInput");
    if (textInput) textInput.focus();

    // SF1. The fallback list at once, the installed fonts when they arrive.
    const fontSelect = document.getElementById("textFont");
    let fontFamilies = new Map();
    if (fontSelect) {
        _fillTextFontSelect(fontSelect, fontFamilies);
        fontSelect.addEventListener("change", () => { fontSelect.dataset.touched = "1"; });
        _textFonts(true).then(families => {
            fontFamilies = families;
            if (fontSelect.isConnected && families.size) _fillTextFontSelect(fontSelect, families);
        });
    }

    const textPos = { x: p.x, y: p.y };

    async function commitText() {
        const text = document.getElementById("textInput")?.value;
        if (!text) { overlay.remove(); return; }
        const font = document.getElementById("textFont")?.value || "Arial";
        const size = parseInt(document.getElementById("textSize")?.value) || 48;
        const bold = document.getElementById("textBold")?.checked;
        const italic = document.getElementById("textItalic")?.checked;
        overlay.remove();

        try { localStorage.setItem(_TEXT_FONT_KEY, font); } catch (_) {}

        const style = `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px "${font}"`;

        // SF1: an installed font's own file, registered before it is used.
        try { await _ensureTextFontFaces(font, fontFamilies.get(font)); } catch (_) {}

        // Bundled / web-font families (e.g. Playfair Display) may not be
        // loaded yet the first time they're used — canvas fillText would
        // silently fall back to a default. Ensure the face is ready first.
        try { await document.fonts.load(style, text); } catch (_) {}

        // Rasterize to a new layer
        C.saveStructuralUndo("Place text");
        const newL = C.makeLayer("Text: " + text.slice(0, 15), "paint");
        newL.ctx.font = style;
        newL.ctx.fillStyle = S.color;
        newL.ctx.textBaseline = "top";
        const lines = text.split("\n");
        const lineHeight = size * 1.2;
        for (let i = 0; i < lines.length; i++) {
            newL.ctx.fillText(lines[i], textPos.x, textPos.y + i * lineHeight);
        }
        S.layers.splice(S.activeLayerIdx + 1, 0, newL);
        S.activeLayerIdx++;
        renderLayerPanel(); renderHistoryPanel(); _redraw();
    }

    document.getElementById("textOk")?.addEventListener("click", commitText);
    document.getElementById("textCancel")?.addEventListener("click", () => overlay.remove());
    textInput?.addEventListener("keydown", ev => {
        if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); commitText(); }
        if (ev.key === "Escape") overlay.remove();
        ev.stopPropagation(); // prevent tool shortcuts while typing
    });
    // Stop all key events from propagating while text overlay is open
    overlay.addEventListener("keydown", ev => ev.stopPropagation());
}

// ========================================================================
// ADJUSTMENT-LAYER WIDGETS
// ========================================================================
// Reusable gradient slider with N draggable handles, and a histogram canvas.
// Used by the Levels / HSL / Brightness editors below.

function _clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

// handle kinds: "black" (down-pointing △ on top edge), "white" (△ on bottom),
// "gamma" (centered ◆), "point" (single tab on top edge for hue/sat/etc).
function buildGradientSlider(opts) {
    // opts: { min, max, step, gradient: cssString | "live", paintTrack?(canvas),
    //        handles: [{ id, value, kind, min?, max?, step? }], onChange(id, value) }
    const root = document.createElement("div");
    root.className = "gradient-slider";
    const track = document.createElement("div");
    track.className = "gradient-slider__track";
    if (opts.gradient && opts.gradient !== "live") track.style.background = opts.gradient;
    let trackCanvas = null;
    if (opts.paintTrack) {
        trackCanvas = document.createElement("canvas");
        trackCanvas.className = "gradient-slider__track-canvas";
        trackCanvas.width = 256; trackCanvas.height = 1;
        track.appendChild(trackCanvas);
    }
    root.appendChild(track);

    const handleEls = {};
    const range = (opts.max - opts.min) || 1;

    function valueToPct(v, min, max) { return ((v - min) / ((max - min) || 1)) * 100; }
    function positionHandles() {
        // Gamma is positioned proportionally between the live black and white handles,
        // log-mapped so g=10 sits at the black handle, g=1 at the midpoint, g=0.1 at the white handle.
        const inBlack = handleEls.black, inWhite = handleEls.white;
        for (const h of opts.handles) {
            const el = handleEls[h.id]; if (!el) continue;
            let pct;
            if (h.kind === "gamma" && inBlack && inWhite) {
                const lo = +inBlack.dataset.value, hi = +inWhite.dataset.value;
                const loPct = valueToPct(lo, opts.min, opts.max);
                const hiPct = valueToPct(hi, opts.min, opts.max);
                const g = +el.dataset.value;
                const frac = _clamp((1 - Math.log10(g)) * 0.5, 0, 1);
                pct = loPct + (hiPct - loPct) * frac;
            } else {
                pct = valueToPct(+el.dataset.value, h.min != null ? h.min : opts.min, h.max != null ? h.max : opts.max);
            }
            el.style.left = _clamp(pct, 0, 100) + "%";
        }
    }

    function setValue(id, v) {
        const el = handleEls[id]; if (!el) return;
        const h = opts.handles.find(x => x.id === id);
        const lo = h.min != null ? h.min : opts.min;
        const hi = h.max != null ? h.max : opts.max;
        el.dataset.value = String(_clamp(v, lo, hi));
        positionHandles();
    }

    function attachDrag(el, h) {
        let active = false;
        function onMove(ev) {
            if (!active) return;
            const r = track.getBoundingClientRect();
            const rel = _clamp((ev.clientX - r.left) / r.width, 0, 1);
            const lo = h.min != null ? h.min : opts.min;
            const hi = h.max != null ? h.max : opts.max;
            let v;
            if (h.kind === "gamma") {
                // Gamma's drag range is the segment between the live black and white
                // handles, log-mapped so center = 1.0, left edge = 10, right edge = 0.1.
                const inBlack = handleEls.black, inWhite = handleEls.white;
                const bPct = inBlack ? valueToPct(+inBlack.dataset.value, opts.min, opts.max) / 100 : 0;
                const wPct = inWhite ? valueToPct(+inWhite.dataset.value, opts.min, opts.max) / 100 : 1;
                const span = Math.max(0.001, wPct - bPct);
                const segRel = _clamp((rel - bPct) / span, 0, 1);
                const t = 1 - segRel * 2;        // 1 at left, -1 at right
                v = _clamp(Math.pow(10, t), 0.1, 9.99);
            } else {
                v = lo + rel * (hi - lo);
                if (h.step) v = Math.round(v / h.step) * h.step;
                else if (opts.step) v = Math.round(v / opts.step) * opts.step;
            }
            el.dataset.value = String(v);
            positionHandles();
            if (opts.onChange) opts.onChange(h.id, v);
        }
        function onUp() {
            active = false;
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
        }
        el.addEventListener("pointerdown", ev => {
            ev.stopPropagation(); ev.preventDefault();
            active = true;
            _capture(el, ev.pointerId);
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
        });
        el.addEventListener("dblclick", ev => {
            ev.stopPropagation();
            if (opts.onResetHandle) opts.onResetHandle(h.id);
        });
    }

    for (const h of opts.handles) {
        const el = document.createElement("div");
        el.className = "gradient-slider__handle gradient-slider__handle--" + h.kind;
        el.dataset.value = String(h.value);
        attachDrag(el, h);
        track.appendChild(el);
        handleEls[h.id] = el;
    }
    positionHandles();

    function paint() {
        if (trackCanvas && opts.paintTrack) opts.paintTrack(trackCanvas);
    }
    paint();

    return { el: root, setValue, repaint: paint };
}

function buildHistogram(opts) {
    // opts: { width, height }
    const wrap = document.createElement("div");
    wrap.className = "histogram";
    const canvas = document.createElement("canvas");
    canvas.width = opts.width || 256;
    canvas.height = opts.height || 60;
    canvas.className = "histogram__canvas";
    wrap.appendChild(canvas);
    const ctx = canvas.getContext("2d", { colorSpace: "srgb" });

    function setSource(imgData) {
        const bins = new Uint32Array(256);
        const d = imgData.data;
        for (let p = 0, len = d.length; p < len; p += 4) {
            const a = d[p + 3];
            if (a === 0) continue;
            // perceptual luminance
            const y = (0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]) | 0;
            bins[y < 0 ? 0 : (y > 255 ? 255 : y)]++;
        }
        let max = 0;
        for (let i = 0; i < 256; i++) if (bins[i] > max) max = bins[i];
        const w = canvas.width, h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        // log-scale
        const lmax = Math.log(1 + max);
        ctx.fillStyle = "rgba(229,231,235,0.85)";
        const bw = w / 256;
        for (let i = 0; i < 256; i++) {
            const v = lmax === 0 ? 0 : Math.log(1 + bins[i]) / lmax;
            const bh = Math.round(v * h);
            ctx.fillRect(i * bw, h - bh, Math.ceil(bw), bh);
        }
    }

    return { el: wrap, setSource };
}

// Helper: build a small numeric input bound to an adjustParam key.
function _buildNumericInput(opts) {
    const inp = document.createElement("input");
    inp.type = "number"; inp.className = "adj-numeric-input";
    inp.min = opts.min; inp.max = opts.max; inp.step = opts.step != null ? opts.step : 1;
    inp.value = opts.value;
    inp.addEventListener("click", e => e.stopPropagation());
    inp.addEventListener("input", () => {
        let v = parseFloat(inp.value);
        if (Number.isNaN(v)) return;
        v = _clamp(v, opts.min, opts.max);
        opts.onChange(v);
    });
    return inp;
}

function _buildResetButton(onReset, title) {
    const b = document.createElement("button");
    b.className = "adj-reset-btn"; b.type = "button";
    b.textContent = "↺";
    b.title = title || ((window.I18N && window.I18N.t) ? window.I18N.t("adjust.reset", "Reset") : "Reset");
    b.addEventListener("click", e => { e.stopPropagation(); onReset(); });
    return b;
}

// Translate an adjustment slider label and the per-slider reset
// tooltip ("Reset {label}"). Mirrors the canvas-ui _t() / data-i18n
// pattern used elsewhere — keeps the call sites concise.
function _adjT(key, fallback, params) {
    return (window.I18N && window.I18N.t) ? window.I18N.t(key, fallback, params) : fallback;
}

function _buildAdjEditor(L, redraw) {
    const wrap = document.createElement("div");
    wrap.className = "adj-editor";
    const ap = L.adjustParams;
    const ad = C._adjustDefaults[L.adjustType];

    // Brightness/Contrast — two -100..100 sliders, plain gray gradient, numeric + reset.
    if (L.adjustType === "brightness") {
        function row(label, key, min, max) {
            const r = document.createElement("div"); r.className = "adj-row";
            const lbl = document.createElement("span"); lbl.className = "adj-label"; lbl.textContent = label;
            const num = _buildNumericInput({
                min, max, step: 1, value: ap[key] | 0,
                onChange: v => { ap[key] = v | 0; L._lutCache = null; sliderApi.setValue("p", v); redraw(); }
            });
            const sliderApi = buildGradientSlider({
                min, max, step: 1,
                gradient: "linear-gradient(to right, #1a1a1a, #f4f4f4)",
                handles: [{ id: "p", value: ap[key] | 0, kind: "point" }],
                onChange: (_id, v) => {
                    ap[key] = Math.round(v); L._lutCache = null;
                    num.value = ap[key]; redraw();
                },
                onResetHandle: () => {
                    ap[key] = ad[key]; L._lutCache = null;
                    sliderApi.setValue("p", ap[key]); num.value = ap[key]; redraw();
                }
            });
            r.appendChild(lbl); r.appendChild(sliderApi.el); r.appendChild(num);
            r.appendChild(_buildResetButton(() => {
                ap[key] = ad[key]; L._lutCache = null;
                sliderApi.setValue("p", ap[key]); num.value = ap[key]; redraw();
            }, _adjT("adjust.resetSlider.tooltip", "Reset " + label, { label: label })));
            return r;
        }
        wrap.appendChild(row(_adjT("adjust.brightness", "Brightness"), "brightness", -100, 100));
        wrap.appendChild(row(_adjT("adjust.contrast",   "Contrast"),   "contrast",   -100, 100));
        return wrap;
    }

    // HSL — model selector, colorize toggle, three sliders with live gradients.
    if (L.adjustType === "hue") {
        const head = document.createElement("div"); head.className = "adj-row adj-row--head";
        const segWrap = document.createElement("div"); segWrap.className = "adj-segmented";
        ["HSL", "HSV"].forEach(m => {
            const b = document.createElement("button"); b.type = "button"; b.textContent = m;
            if (ap.model === m) b.classList.add("active");
            b.addEventListener("click", e => {
                e.stopPropagation();
                ap.model = m;
                segWrap.querySelectorAll("button").forEach(x => x.classList.toggle("active", x.textContent === m));
                redraw();
            });
            segWrap.appendChild(b);
        });
        const colLabel = document.createElement("label"); colLabel.className = "adj-checkbox";
        const colInp = document.createElement("input"); colInp.type = "checkbox"; colInp.checked = !!ap.colorize;
        colInp.addEventListener("click", e => e.stopPropagation());
        colInp.addEventListener("change", () => { ap.colorize = colInp.checked; redraw(); });
        colLabel.appendChild(colInp); colLabel.appendChild(document.createTextNode(" " + _adjT("adjust.colorize", "Colorize")));
        head.appendChild(segWrap); head.appendChild(colLabel);
        wrap.appendChild(head);

        function paintHueTrack(canvas) {
            const cx = canvas.getContext("2d", { colorSpace: "srgb" });
            const w = canvas.width, h = canvas.height;
            for (let x = 0; x < w; x++) {
                const hue = (x / w) * 360;
                cx.fillStyle = "hsl(" + hue + ", 100%, 50%)"; cx.fillRect(x, 0, 1, h);
            }
        }
        function paintSatTrack(canvas) {
            const cx = canvas.getContext("2d", { colorSpace: "srgb" }); const w = canvas.width, h = canvas.height;
            const baseHue = ((ap.hue || 0) % 360 + 360) % 360;
            for (let x = 0; x < w; x++) {
                const t = x / w * 100;
                cx.fillStyle = "hsl(" + baseHue + "," + t + "%, 50%)"; cx.fillRect(x, 0, 1, h);
            }
        }
        function paintLightTrack(canvas) {
            const cx = canvas.getContext("2d", { colorSpace: "srgb" }); const w = canvas.width, h = canvas.height;
            const baseHue = ((ap.hue || 0) % 360 + 360) % 360;
            for (let x = 0; x < w; x++) {
                const t = x / w * 100;
                cx.fillStyle = "hsl(" + baseHue + ", 100%, " + t + "%)"; cx.fillRect(x, 0, 1, h);
            }
        }

        const sliders = {};
        function makeRow(label, key, min, max, paint) {
            const r = document.createElement("div"); r.className = "adj-row";
            const lbl = document.createElement("span"); lbl.className = "adj-label"; lbl.textContent = label;
            const num = _buildNumericInput({
                min, max, step: 1, value: ap[key] | 0,
                onChange: v => { ap[key] = v | 0; sliderApi.setValue("p", v); _repaintDeps(key); redraw(); }
            });
            const sliderApi = buildGradientSlider({
                min, max, step: 1, paintTrack: paint,
                handles: [{ id: "p", value: ap[key] | 0, kind: "point" }],
                onChange: (_id, v) => {
                    ap[key] = Math.round(v); num.value = ap[key];
                    _repaintDeps(key); redraw();
                },
                onResetHandle: () => {
                    ap[key] = ad[key]; sliderApi.setValue("p", ap[key]);
                    num.value = ap[key]; _repaintDeps(key); redraw();
                }
            });
            sliders[key] = sliderApi;
            r.appendChild(lbl); r.appendChild(sliderApi.el); r.appendChild(num);
            r.appendChild(_buildResetButton(() => {
                ap[key] = ad[key]; sliderApi.setValue("p", ap[key]);
                num.value = ap[key]; _repaintDeps(key); redraw();
            }, _adjT("adjust.resetSlider.tooltip", "Reset " + label, { label: label })));
            return r;
        }
        function _repaintDeps(changedKey) {
            // Hue affects sat & light gradients; otherwise self-only.
            if (changedKey === "hue") {
                if (sliders.saturation) sliders.saturation.repaint();
                if (sliders.lightness)  sliders.lightness.repaint();
            }
        }
        wrap.appendChild(makeRow(_adjT("adjust.hue",        "Hue"),        "hue",        -180, 180, paintHueTrack));
        wrap.appendChild(makeRow(_adjT("adjust.saturation", "Saturation"), "saturation", -100, 100, paintSatTrack));
        wrap.appendChild(makeRow(_adjT("adjust.lightness",  "Lightness"),  "lightness",  -100, 100, paintLightTrack));

        const foot = document.createElement("div"); foot.className = "adj-row adj-row--foot";
        const resetAll = document.createElement("button"); resetAll.type = "button"; resetAll.className = "adj-button";
        resetAll.textContent = _adjT("adjust.resetAll", "Reset all");
        resetAll.addEventListener("click", e => {
            e.stopPropagation();
            Object.assign(ap, ad);
            renderLayerPanel(); redraw();
        });
        foot.appendChild(resetAll);
        wrap.appendChild(foot);
        return wrap;
    }

    // Levels — histogram, input slider with 3 handles, output slider with 2, numerics, auto + reset.
    if (L.adjustType === "levels") {
        const layerIdx = S.layers.indexOf(L);
        const histo = buildHistogram({ width: 256, height: 60 });
        wrap.appendChild(histo.el);

        let sourceImgData = null;
        function refreshHistogram() {
            try {
                const c = C._compositeLayersBelow(layerIdx);
                sourceImgData = c.getContext("2d", { colorSpace: "srgb" }).getImageData(0, 0, c.width, c.height);
                histo.setSource(sourceImgData);
            } catch (e) {
                console.error("[StudioUI] histogram build failed", e);
            }
        }
        refreshHistogram();

        const grayGrad = "linear-gradient(to right, #000, #fff)";

        // Input row with black/gamma/white
        const inSlider = buildGradientSlider({
            min: 0, max: 1, step: 0.001,
            gradient: grayGrad,
            handles: [
                { id: "black", value: ap.levInBlack || 0,   kind: "black" },
                { id: "gamma", value: ap.levGamma   || 1,   kind: "gamma", min: 0.1, max: 9.99 },
                { id: "white", value: ap.levInWhite || 1,   kind: "white" }
            ],
            onChange: (id, v) => {
                if (id === "black") ap.levInBlack = _clamp(v, 0, ap.levInWhite - 0.001);
                if (id === "white") ap.levInWhite = _clamp(v, ap.levInBlack + 0.001, 1);
                if (id === "gamma") ap.levGamma   = _clamp(v, 0.1, 9.99);
                L._lutCache = null;
                inBlackNum.value = Math.round(ap.levInBlack * 255);
                inWhiteNum.value = Math.round(ap.levInWhite * 255);
                gammaNum.value   = ap.levGamma.toFixed(2);
                inSlider.setValue("black", ap.levInBlack);
                inSlider.setValue("white", ap.levInWhite);
                inSlider.setValue("gamma", ap.levGamma);
                redraw();
            },
            onResetHandle: id => {
                if (id === "black") { ap.levInBlack = 0; inBlackNum.value = 0; }
                if (id === "white") { ap.levInWhite = 1; inWhiteNum.value = 255; }
                if (id === "gamma") { ap.levGamma   = 1; gammaNum.value = "1.00"; }
                L._lutCache = null;
                inSlider.setValue(id, id === "white" ? 1 : id === "gamma" ? 1 : 0);
                redraw();
            }
        });

        const inRow = document.createElement("div"); inRow.className = "adj-row";
        const inLbl = document.createElement("span"); inLbl.className = "adj-label"; inLbl.textContent = _adjT("adjust.input", "Input");
        inRow.appendChild(inLbl); inRow.appendChild(inSlider.el);
        wrap.appendChild(inRow);

        const inNumRow = document.createElement("div"); inNumRow.className = "adj-row adj-row--nums";
        const inBlackNum = _buildNumericInput({
            min: 0, max: 254, step: 1, value: Math.round((ap.levInBlack || 0) * 255),
            onChange: v => {
                ap.levInBlack = _clamp(v / 255, 0, ap.levInWhite - 0.001);
                L._lutCache = null;
                inSlider.setValue("black", ap.levInBlack); redraw();
            }
        });
        const gammaNum = _buildNumericInput({
            min: 0.1, max: 9.99, step: 0.01, value: (ap.levGamma || 1).toFixed(2),
            onChange: v => {
                ap.levGamma = _clamp(v, 0.1, 9.99); L._lutCache = null;
                inSlider.setValue("gamma", ap.levGamma); redraw();
            }
        });
        const inWhiteNum = _buildNumericInput({
            min: 1, max: 255, step: 1, value: Math.round((ap.levInWhite != null ? ap.levInWhite : 1) * 255),
            onChange: v => {
                ap.levInWhite = _clamp(v / 255, ap.levInBlack + 0.001, 1);
                L._lutCache = null;
                inSlider.setValue("white", ap.levInWhite); redraw();
            }
        });
        inNumRow.appendChild(inBlackNum); inNumRow.appendChild(gammaNum); inNumRow.appendChild(inWhiteNum);
        wrap.appendChild(inNumRow);

        // Output row
        const outSlider = buildGradientSlider({
            min: 0, max: 1, step: 0.001,
            gradient: grayGrad,
            handles: [
                { id: "black", value: ap.levOutBlack || 0, kind: "black" },
                { id: "white", value: ap.levOutWhite || 1, kind: "white" }
            ],
            onChange: (id, v) => {
                if (id === "black") ap.levOutBlack = _clamp(v, 0, ap.levOutWhite - 0.001);
                if (id === "white") ap.levOutWhite = _clamp(v, ap.levOutBlack + 0.001, 1);
                L._lutCache = null;
                outBlackNum.value = Math.round(ap.levOutBlack * 255);
                outWhiteNum.value = Math.round(ap.levOutWhite * 255);
                outSlider.setValue("black", ap.levOutBlack);
                outSlider.setValue("white", ap.levOutWhite);
                redraw();
            },
            onResetHandle: id => {
                if (id === "black") { ap.levOutBlack = 0; outBlackNum.value = 0; outSlider.setValue("black", 0); }
                if (id === "white") { ap.levOutWhite = 1; outWhiteNum.value = 255; outSlider.setValue("white", 1); }
                L._lutCache = null; redraw();
            }
        });

        const outRow = document.createElement("div"); outRow.className = "adj-row";
        const outLbl = document.createElement("span"); outLbl.className = "adj-label"; outLbl.textContent = _adjT("adjust.output", "Output");
        outRow.appendChild(outLbl); outRow.appendChild(outSlider.el);
        wrap.appendChild(outRow);

        const outNumRow = document.createElement("div"); outNumRow.className = "adj-row adj-row--nums";
        const outBlackNum = _buildNumericInput({
            min: 0, max: 254, step: 1, value: Math.round((ap.levOutBlack || 0) * 255),
            onChange: v => {
                ap.levOutBlack = _clamp(v / 255, 0, ap.levOutWhite - 0.001);
                L._lutCache = null;
                outSlider.setValue("black", ap.levOutBlack); redraw();
            }
        });
        const outWhiteNum = _buildNumericInput({
            min: 1, max: 255, step: 1, value: Math.round((ap.levOutWhite != null ? ap.levOutWhite : 1) * 255),
            onChange: v => {
                ap.levOutWhite = _clamp(v / 255, ap.levOutBlack + 0.001, 1);
                L._lutCache = null;
                outSlider.setValue("white", ap.levOutWhite); redraw();
            }
        });
        outNumRow.appendChild(outBlackNum); outNumRow.appendChild(outWhiteNum);
        wrap.appendChild(outNumRow);

        // Buttons row: refresh histogram, auto-levels, reset all
        const btnRow = document.createElement("div"); btnRow.className = "adj-row adj-row--foot";
        const refreshBtn = document.createElement("button"); refreshBtn.type = "button"; refreshBtn.className = "adj-button";
        refreshBtn.textContent = _adjT("adjust.refreshHistogram", "Refresh histogram");
        refreshBtn.addEventListener("click", e => { e.stopPropagation(); refreshHistogram(); });

        const autoBtn = document.createElement("button"); autoBtn.type = "button"; autoBtn.className = "adj-button";
        autoBtn.textContent = _adjT("adjust.auto", "Auto");
        autoBtn.dataset.i18nTitle = "tooltip.histogramAutoStretch";
        autoBtn.title = (window.I18N && window.I18N.t)
            ? window.I18N.t("tooltip.histogramAutoStretch",
                "Stretch input black/white to histogram 0.1% / 99.9% percentile")
            : "Stretch input black/white to histogram 0.1% / 99.9% percentile";
        autoBtn.addEventListener("click", e => {
            e.stopPropagation();
            if (!sourceImgData) return;
            const bins = new Uint32Array(256);
            const d = sourceImgData.data; let total = 0;
            for (let p = 0, len = d.length; p < len; p += 4) {
                if (d[p + 3] === 0) continue;
                const y = (0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]) | 0;
                bins[y < 0 ? 0 : (y > 255 ? 255 : y)]++; total++;
            }
            if (!total) return;
            const lo = total * 0.001, hi = total * 0.999;
            let acc = 0, bv = 0, wv = 255;
            for (let i = 0; i < 256; i++) { acc += bins[i]; if (acc >= lo) { bv = i; break; } }
            acc = 0;
            for (let i = 0; i < 256; i++) { acc += bins[i]; if (acc >= hi) { wv = i; break; } }
            ap.levInBlack = bv / 255;
            ap.levInWhite = Math.max(ap.levInBlack + 0.001, wv / 255);
            L._lutCache = null;
            inBlackNum.value = bv; inWhiteNum.value = wv;
            inSlider.setValue("black", ap.levInBlack);
            inSlider.setValue("white", ap.levInWhite);
            redraw();
        });

        const resetBtn = document.createElement("button"); resetBtn.type = "button"; resetBtn.className = "adj-button";
        resetBtn.textContent = _adjT("adjust.reset", "Reset");
        resetBtn.addEventListener("click", e => {
            e.stopPropagation();
            Object.assign(ap, ad); L._lutCache = null;
            renderLayerPanel(); redraw();
        });

        btnRow.appendChild(refreshBtn); btnRow.appendChild(autoBtn); btnRow.appendChild(resetBtn);
        wrap.appendChild(btnRow);
        return wrap;
    }

    return wrap;
}

// ========================================================================
// LAYER PANEL
// ========================================================================
// ---- the Masks panel (M1, Evidence/NAMED-MASKS-SPEC.md section 3) ----------
// One row for the Inpaint mask (always first; cannot be renamed or deleted)
// and one per named mask. Clicking a row makes it what the Mask tool paints;
// Ctrl-click loads it as the selection (Shift adds, Alt subtracts, Shift+Alt
// intersects). Names are text only: a word mask is named after a prompt word.
function _maskOriginText(m) {
    if (m === S.mask) return "Generation mask";
    const o = m.origin || {};
    if (o.kind === "word") return "Word: " + (o.word || "");
    if (o.kind === "selection") return "From selection";
    if (o.kind === "psd") return "From a PSD";
    if (o.kind === "range") return o.band ? "Range: " + o.band : "Range: " + (o.colour || "colour");
    return "Painted";
}
// CT9 groundwork: Canvas Size. Grow or trim the document around an anchor,
// nothing scaled (`C.canvasSize`). Sizes are rounded to a multiple of 8, as
// Crop rounds them, because that is what generation takes.
function _openCanvasSizeDialog() {
    if (document.getElementById("canvasSizeDialog")) return;
    const overlay = document.createElement("div");
    overlay.id = "canvasSizeDialog";
    overlay.style.cssText = "position:fixed;inset:0;z-index:300;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;";
    const box = document.createElement("div");
    box.style.cssText = "background:var(--bg-surface);border:1px solid var(--border);border-radius:10px;padding:16px;min-width:280px;box-shadow:0 8px 32px rgba(0,0,0,0.5);display:flex;flex-direction:column;gap:10px;";
    box.innerHTML = `<strong>${_i18n("dialog.canvasSize.title", "Canvas Size")}</strong>
        <div style="display:flex;gap:10px;align-items:center;">
          <label>${_i18n("ui.dims.width", "Width")} <input id="csWidth" type="number" min="8" step="8" style="width:80px" class="param-val"></label>
          <label>${_i18n("ui.dims.height", "Height")} <input id="csHeight" type="number" min="8" step="8" style="width:80px" class="param-val"></label>
        </div>
        <div style="display:flex;gap:12px;align-items:center;">
          <span>${_i18n("dialog.canvasSize.anchor", "Anchor")}</span>
          <div id="csAnchor" style="display:grid;grid-template-columns:repeat(3,22px);gap:3px;"></div>
        </div>
        <p style="margin:0;font-size:11px;color:var(--text-3,#999);">${_i18n("dialog.canvasSize.note", "Nothing is scaled: new space is transparent, and a smaller size trims. Rounded to a multiple of 8.")}</p>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="defaults-btn" id="csCancel">${_i18n("dialog.cancel", "Cancel")}</button>
          <button class="defaults-btn" id="csApply">${_i18n("dialog.apply", "Apply")}</button>
        </div>`;
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    box.querySelector("#csWidth").value = S.W;
    box.querySelector("#csHeight").value = S.H;
    let anchor = [0.5, 0.5];
    const grid = box.querySelector("#csAnchor");
    for (const ay of [0, 0.5, 1]) for (const ax of [0, 0.5, 1]) {
        const b = document.createElement("button");
        b.className = "ctx-mode-btn"; b.dataset.ax = ax; b.dataset.ay = ay;
        b.style.cssText = "width:22px;height:22px;padding:0;";
        b.title = (ay === 0 ? "Top" : ay === 1 ? "Bottom" : "Middle") + " " + (ax === 0 ? "left" : ax === 1 ? "right" : "centre");
        if (ax === 0.5 && ay === 0.5) b.classList.add("active");
        b.addEventListener("click", () => {
            grid.querySelectorAll("button").forEach(x => x.classList.remove("active"));
            b.classList.add("active"); anchor = [ax, ay];
        });
        grid.appendChild(b);
    }
    const close = () => overlay.remove();
    box.querySelector("#csCancel").addEventListener("click", close);
    overlay.addEventListener("pointerdown", e => { if (e.target === overlay) close(); });
    box.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    box.querySelector("#csApply").addEventListener("click", () => {
        const w = Math.max(8, Math.round(Number(box.querySelector("#csWidth").value) / 8) * 8);
        const h = Math.max(8, Math.round(Number(box.querySelector("#csHeight").value) / 8) * 8);
        if (!Number.isFinite(w) || !Number.isFinite(h)) return;
        close();
        if (!C.canvasSize(w, h, anchor[0], anchor[1])) return;
        stopMarchingAnts();
        const wEl = document.getElementById("paramWidth"), hEl = document.getElementById("paramHeight");
        if (wEl) wEl.value = w;
        if (hEl) hEl.value = h;
        syncCanvasToViewport(); C.zoomFit(); updateStatus();
        renderLayerPanel(); renderMaskPanel(); renderHistoryPanel(); _redraw();
        if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
    });
    box.querySelector("#csWidth").focus();
}

// CT9: Outpaint. Grows the chosen sides, pre-fills them from the picture's
// edge (a layer of its own), masks them plus an overlap and arms inpainting
// (`C.outpaintPrepare`); the owner then presses Generate with their own
// inpaint settings. Sides are rounded to a multiple of 8, as Crop is.
function _openOutpaintDialog() {
    if (document.getElementById("outpaintDialog")) return;
    const overlay = document.createElement("div");
    overlay.id = "outpaintDialog";
    overlay.style.cssText = "position:fixed;inset:0;z-index:300;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;";
    const box = document.createElement("div");
    box.style.cssText = "background:var(--bg-surface);border:1px solid var(--border);border-radius:10px;padding:16px;min-width:300px;box-shadow:0 8px 32px rgba(0,0,0,0.5);display:flex;flex-direction:column;gap:10px;";
    const field = (id, label, value) => `<label style="display:flex;justify-content:space-between;gap:8px;align-items:center;">${label}
        <input id="${id}" type="number" min="0" step="8" value="${value}" style="width:80px" class="param-val"></label>`;
    box.innerHTML = `<strong>${_i18n("dialog.outpaint.title", "Outpaint")}</strong>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 16px;">
          ${field("opLeft", _i18n("dialog.outpaint.left", "Left"), 0)}${field("opRight", _i18n("dialog.outpaint.right", "Right"), 256)}
          ${field("opTop", _i18n("dialog.outpaint.top", "Top"), 0)}${field("opBottom", _i18n("dialog.outpaint.bottom", "Bottom"), 0)}
        </div>
        ${field("opOverlap", _i18n("dialog.outpaint.overlap", "Overlap into the picture"), 32)}
        <label style="display:flex;gap:8px;align-items:center;" title="${_i18n("dialog.outpaint.refine.tooltip", "A second, light pass over the new area at full detail. Off: one pass, faster.")}">
          <input id="opRefine" type="checkbox"${window.Prefs?.get?.("outpaint_refine") ? " checked" : ""}> ${_i18n("dialog.outpaint.refine", "Refine new area (slower, crisper)")}</label>
        <p style="margin:0;font-size:11px;color:var(--text-3,#999);max-width:300px;">${_i18n("dialog.outpaint.note", "The new area is filled from the picture's edge (a layer, \"Outpaint fill\") and masked with an overlap; then press Generate. Your inpaint settings are used as they are -- a high Denoise blends the new area best.")}</p>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="defaults-btn" id="opCancel">${_i18n("dialog.cancel", "Cancel")}</button>
          <button class="defaults-btn" id="opApply">${_i18n("dialog.outpaint.extend", "Extend")}</button>
        </div>`;
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    box.querySelector("#opCancel").addEventListener("click", close);
    overlay.addEventListener("pointerdown", e => { if (e.target === overlay) close(); });
    box.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    const px = id => Math.max(0, Math.round((Number(box.querySelector("#" + id).value) || 0) / 8) * 8);
    box.querySelector("#opApply").addEventListener("click", () => {
        const sides = { left: px("opLeft"), right: px("opRight"), top: px("opTop"), bottom: px("opBottom") };
        const overlap = Math.max(0, Math.round(Number(box.querySelector("#opOverlap").value) || 0));
        // Owner: "Refine optional" -- off unless chosen, and remembered.
        const refine = !!box.querySelector("#opRefine")?.checked;
        try { window.Prefs?.set?.("outpaint_refine", refine); } catch (_) {}
        close();
        const done = C.outpaintPrepare(sides, overlap, { refine });
        if (!done) { if (window.showToast) showToast(_i18n("dialog.outpaint.noSide", "Choose at least one side to extend."), "info"); return; }
        stopMarchingAnts();
        const wEl = document.getElementById("paramWidth"), hEl = document.getElementById("paramHeight");
        if (wEl) wEl.value = done.width;
        if (hEl) hEl.value = done.height;
        syncCanvasToViewport(); C.zoomFit(); updateStatus();
        renderLayerPanel(); renderMaskPanel(); renderHistoryPanel(); _updateMaskToggleUI(); _redraw();
        if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
        if (window.showToast) showToast(_i18n("dialog.outpaint.ready", "Ready to outpaint: {width}×{height}. Press Generate.", { width: done.width, height: done.height }), "success");
    });
    box.querySelector("#opRight").focus();
}

// CT5: "From range…" -- a small menu under the Masks panel button. Each entry
// makes one soft named mask from the visible picture (Develop off).
function _openRangeMenu(anchor) {
    let menu = document.getElementById("maskRangeMenu");
    if (menu) { menu.remove(); return; }
    menu = document.createElement("div");
    menu.id = "maskRangeMenu";
    menu.style.cssText = "position:fixed;z-index:200;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:4px;box-shadow:0 4px 16px rgba(0,0,0,0.5);display:flex;flex-direction:column;gap:2px;";
    const make = (spec) => {
        menu.remove();
        const m = C.createRangeMask(spec);
        if (!m) return;
        renderMaskPanel(); renderHistoryPanel(); _updateMaskToggleUI(); _redraw();
        if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
    };
    const items = [
        [_i18n("mask.range.highlights", "Highlights"), () => make({ kind: "luminance", band: "highlights" })],
        [_i18n("mask.range.midtones", "Midtones"), () => make({ kind: "luminance", band: "midtones" })],
        [_i18n("mask.range.shadows", "Shadows"), () => make({ kind: "luminance", band: "shadows" })],
        [_i18n("mask.range.colour", "Colour range (foreground colour)…"), () => {
            const ans = prompt(_i18n("mask.range.fuzziness", "Fuzziness for {colour}? (1-255: how far from the colour still counts)", { colour: S.color }), "40");
            if (ans === null) { menu.remove(); return; }
            const fuzz = Math.round(Number(ans));
            if (!(fuzz >= 1 && fuzz <= 255)) {
                menu.remove();
                if (window.showToast) showToast(_i18n("mask.range.fuzzinessInvalid", "Enter a whole number from 1 to 255."), "error");
                return;
            }
            make({ kind: "colour", hex: S.color, fuzz });
        }],
    ];
    for (const [label, fn] of items) {
        const b = document.createElement("button");
        b.className = "ctx-menu-item"; b.textContent = label;
        b.style.cssText = "text-align:left;padding:5px 12px;background:transparent;border:0;color:inherit;cursor:pointer;border-radius:4px;";
        b.addEventListener("mouseenter", () => b.style.background = "var(--accent-dim, #333)");
        b.addEventListener("mouseleave", () => b.style.background = "transparent");
        b.addEventListener("click", fn);
        menu.appendChild(b);
    }
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(r.left, window.innerWidth - 260)) + "px";
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - 160) + "px";
    setTimeout(() => document.addEventListener("pointerdown", function away(ev) {
        if (menu.contains(ev.target) || anchor.contains(ev.target)) return;   // the button toggles it itself
        menu.remove(); document.removeEventListener("pointerdown", away, true);
    }, true), 0);
}

// S8a: remake a word mask from its recipe (words, view, part, Grow, Feather)
// on the active layer's picture, in place.
async function _remakeWordMask(m) {
    const L = C.activeLayer(), o = m.origin || {};
    const toast = (text, kind) => window.showToast?.(text, kind || "info");
    if (!L || !L.source) { toast(_i18n("mask.word.noData", "The active layer has no word data: place a Studio picture on it first.")); return; }
    const words = Array.isArray(o.words) && o.words.length ? o.words : [o.word];
    const body = { content_hash: L.source.content_hash, words };
    if (o.view === "object" && o.part) body.part = o.part;
    let data;
    try {
        data = await _wordMaskRequest(body);
        if (!data.available && data.need_picture && C.layerSourceFresh(L)) {
            const m0 = L.source.matrix || [1, 0, 0, 1, 0, 0];
            if (m0[0] === 1 && !m0[1] && !m0[2] && m0[3] === 1 && !m0[4] && !m0[5]
                    && S.W === L.source.width && S.H === L.source.height) {
                data = await _wordMaskRequest({ ...body, image_b64: L.canvas.toDataURL("image/png") });
            }
        }
    } catch (e) { toast("The mask could not be remade: " + e.message, "error"); return; }
    if (!data.available) { toast(data.message || "That picture has no word data.", "error"); return; }
    const p = data.previews[o.view];
    if (!p) { toast("The mask could not be remade.", "error"); return; }
    let cov;
    try { cov = await _decodeGreyPng(p.png, data.width, data.height); } catch (_) { toast("The mask could not be remade.", "error"); return; }
    cov = C.shapeCoverage(cov, data.width, data.height, o.grow || 0, o.feather || 0);
    const made = C.remakeWordMask(m.id, L.id, cov, data.width, data.height);
    if (!made) { toast("The mask could not be remade.", "error"); return; }
    toast(made.stale ? "Remade “" + m.name + "”. The layer has been edited since its picture was made; the mask may not line up."
                     : "Remade “" + m.name + "” on “" + L.name + "”.", made.stale ? "warning" : "success");
    renderMaskPanel(); renderHistoryPanel(); _updateMaskToggleUI(); _redraw();
    if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
}
const _WORD_METHOD = { object: "Object", "object-small": "Object (small part)",
                       "object-part": "Object (another shape)", "object-click": "Object (clicked)", area: "Area / light",
                       everything: "Everything else" };
function _maskTooltip(m, id) {
    if (id == null) return "Inpaint mask: what inpaints while this row is selected";
    const o = m.origin || {}, parts = [];
    if (o.kind === "word") {
        const words = Array.isArray(o.words) && o.words.length ? o.words.join(" + ") : (o.word || "");
        parts.push("Word mask: " + words + (_WORD_METHOD[o.method] ? " (" + _WORD_METHOD[o.method] + ")" : ""));
        if (o.grow || o.feather) parts.push("grow " + (o.grow | 0) + " px, feather " + (o.feather | 0) + " px");
    } else {
        parts.push(o.kind === "selection" ? "Mask from a selection"
                   : o.kind === "psd" ? "Mask from a PSD layer mask"
                   : o.kind === "range" ? (o.band ? "Mask of the picture's " + o.band
                                                  : "Mask of colour " + (o.colour || "") + ", fuzziness " + (o.fuzz | 0))
                   : "Painted mask");
    }
    for (const [key, verb] of [["created", "made"], ["remade", "remade"]]) {
        const when = o[key] ? new Date(o[key]) : null;
        if (when && !isNaN(when)) parts.push(verb + " " + when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
    }
    return parts.join(" · ");
}
function _selectionModeOf(e) {
    if (e.shiftKey && e.altKey) return "intersect";
    if (e.shiftKey) return "add";
    if (e.altKey) return "subtract";
    return "replace";
}
function _maskRow(m, id) {
    const isTarget = S.editingMask && (id == null ? C.paintingInpaintMask() : S.maskTarget === id);
    const row = document.createElement("div");
    row.className = "layer-item" + (isTarget ? " selected" : "");
    row.dataset.maskId = id == null ? "inpaint" : String(id);

    const thumb = document.createElement("div");
    thumb.className = "layer-thumb";
    if (m.canvas) {
        try {
            const tc = document.createElement("canvas"); tc.width = 32; tc.height = 32;
            const tx = tc.getContext("2d", { colorSpace: "srgb" });
            tx.fillStyle = "#1a1a1e"; tx.fillRect(0, 0, 32, 32);
            tx.drawImage(m.canvas, 0, 0, S.W, S.H, 0, 0, 32, 32);
            thumb.style.backgroundImage = `url(${tc.toDataURL()})`;
            thumb.style.backgroundSize = "cover";
        } catch (_) {}
    }

    const info = document.createElement("div");
    info.className = "layer-info";
    const nameEl = document.createElement("div");
    nameEl.className = "layer-name";
    nameEl.textContent = id == null ? "Inpaint" : m.name;
    const meta = document.createElement("div");
    meta.className = "layer-meta";
    meta.textContent = _maskOriginText(m);
    // M3: the mask the next inpaint sends -- the selected one.
    if (id == null ? S.maskTarget == null : S.maskTarget === id) {
        const used = document.createElement("span");
        used.className = "mask-inpaint-badge";
        used.textContent = _i18n("mask.row.usedForInpainting", " · used for inpainting");
        meta.appendChild(used);
    }
    info.appendChild(nameEl); info.appendChild(meta);
    if (id != null) {
        nameEl.addEventListener("dblclick", e => {
            e.stopPropagation();
            nameEl.contentEditable = "true"; nameEl.focus();
            const range = document.createRange(); range.selectNodeContents(nameEl);
            const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
            nameEl.addEventListener("blur", () => {
                nameEl.contentEditable = "false";
                if (C.renameMask(id, nameEl.textContent)) renderHistoryPanel();
                renderMaskPanel(); _syncMaskTargetLabel();
            }, { once: true });
            nameEl.addEventListener("keydown", ev => {
                if (ev.key === "Enter") { ev.preventDefault(); nameEl.blur(); }
                if (ev.key === "Escape") { nameEl.textContent = m.name; nameEl.blur(); }
                ev.stopPropagation();
            });
        });
    }

    const vis = document.createElement("div");
    vis.className = "layer-vis";
    vis.title = m.visible ? "Hide overlay" : "Show overlay";
    vis.style.opacity = m.visible ? "1" : "0.35";
    vis.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
    vis.addEventListener("click", e => {
        e.stopPropagation();
        m.visible = !m.visible;
        if (C.markCompositeDirty) C.markCompositeDirty();
        renderMaskPanel(); _redraw();
        if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
    });

    // Extras: the mask's colour (a named mask's can change), and a tooltip
    // with what it is and when it was made. Text only.
    const swatch = document.createElement(id == null ? "span" : "button");
    swatch.className = "mask-swatch";
    swatch.style.background = C.maskColorOf(m);
    if (id != null) {
        swatch.type = "button";
        swatch.title = _i18n("mask.row.colour", "Mask colour");
        swatch.addEventListener("click", e => {
            e.stopPropagation();
            // Studio's own picker (CP1), not the system colour dialog.
            window.StudioColorPicker.open(swatch, C.maskColorOf(m), {
                onChange(hex) {
                    if (C.setMaskColor(id, hex)) {
                        renderMaskPanel(); renderHistoryPanel(); _redraw();
                        if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
                    }
                },
            });
        });
    }
    row.title = _maskTooltip(m, id);
    row.appendChild(thumb); row.appendChild(info);
    // S8a: a word mask's recipe remade on the active layer's picture.
    const o = m.origin || {};
    if (id != null && o.kind === "word" && o.view && o.method !== "object-click") {
        const remake = document.createElement("button");
        remake.type = "button"; remake.className = "mask-remake";
        remake.textContent = "↻";
        remake.title = _i18n("mask.row.remake", "Remake from the same words on the active layer's picture (keeps this mask)");
        remake.addEventListener("click", e => { e.stopPropagation(); _remakeWordMask(m); });
        row.appendChild(remake);
    }
    row.appendChild(swatch); row.appendChild(vis);
    row.addEventListener("click", e => {
        if (e.ctrlKey || e.metaKey) {
            C.selectionStep("Select: Load " + (id == null ? "Inpaint" : m.name), () => C.loadMaskAsSelection(id, _selectionModeOf(e)));
            if (S.selection.active) startMarchingAnts(); else stopMarchingAnts();
            renderHistoryPanel(); _redraw();
            return;
        }
        C.setMaskTarget(id);
        setTool("mask");
        renderMaskPanel(); _redraw();
    });
    return row;
}
function renderMaskPanel() {
    const panel = document.getElementById("masksList");
    if (!panel) return;
    panel.replaceChildren(_maskRow(S.mask, null), ...S.masks.map(m => _maskRow(m, m.id)));
    // Delete removes a named mask. The Inpaint mask is always there, so with
    // its row chosen Delete clears it instead (the owner, 2026-10-15: Delete
    // did nothing on that row).
    const del = document.getElementById("maskDel");
    if (del) {
        const inpaint = S.maskTarget == null;
        del.disabled = inpaint && !(S.editingMask && C.hasGenerationMask());
        del.title = inpaint ? "Clear the Inpaint mask (it cannot be deleted)" : "Delete";
    }
}

// ---- "From word..." (M2, Evidence/NAMED-MASKS-SPEC.md section 6) -----------
// For the active layer's picture: its words with strength bars; a word shows
// three previews over the picture (Object / Area or light / Everything
// else); clicking one makes a named mask through the layer's current
// transform. A layer changed since its picture was placed is warned about,
// and the mask is still made (6.5). Every name and word is text only.
const _WORD_PREVIEWS = [
    ["object", _i18n("mask.word.object", "Object"), _i18n("mask.word.object.hint", "Crisp edge: a person, a candle, a sun")],
    ["area", _i18n("mask.word.area", "Area / light"), _i18n("mask.word.area.hint", "Soft: sky, glow, reflections")],
    ["everything", _i18n("mask.word.everything", "Everything else"), _i18n("mask.word.everything.hint", "All but the picture's objects: room, background")],
];
async function _wordMaskRequest(body) {
    const base = (window.API && window.API.base) || "";
    const r = await fetch(base + "/studio/masks/word", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
    return data;
}
/** A greyscale PNG (base64) -> its 0..255 values, one per pixel. */
function _decodeGreyPng(b64, w, h) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const c = document.createElement("canvas"); c.width = w; c.height = h;
            const x = c.getContext("2d", { colorSpace: "srgb" });
            x.drawImage(img, 0, 0, w, h);
            const d = x.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h);
            for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
            resolve(out);
        };
        img.onerror = () => reject(new Error("preview did not decode"));
        img.src = "data:image/png;base64," + b64;
    });
}
// The previews' thumbnails: the layer, with a mask (`cw` x `ch`, covering the
// picture's `pw` x `ph`) drawn over it through the layer's matrix.
function _wordPreviewThumb(L, cov, cw, ch, pw, ph, size) {
    const scale = size / Math.max(S.W, S.H);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(S.W * scale)); c.height = Math.max(1, Math.round(S.H * scale));
    const x = c.getContext("2d", { colorSpace: "srgb" });
    x.fillStyle = "#1a1a1e"; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(L.canvas, 0, 0, c.width, c.height);
    const mc = document.createElement("canvas"); mc.width = cw; mc.height = ch;
    const mx = mc.getContext("2d", { colorSpace: "srgb" });
    // Tinted in the colour the new mask will take (extras: a colour per mask).
    const next = C.MASK_COLORS[(Math.max(1, S._nextMaskId) - 1) % C.MASK_COLORS.length];
    const img = mx.createImageData(cw, ch), rgb = C.hexRgb(next);
    for (let i = 0; i < cov.length; i++) {
        const j = i * 4; img.data[j] = rgb.r; img.data[j + 1] = rgb.g; img.data[j + 2] = rgb.b; img.data[j + 3] = cov[i];
    }
    mx.putImageData(img, 0, 0);
    const m = (L.source && L.source.matrix) || [1, 0, 0, 1, 0, 0];
    x.save();
    x.setTransform(m[0] * scale, m[1] * scale, m[2] * scale, m[3] * scale, m[4] * scale, m[5] * scale);
    x.globalAlpha = 0.6;
    x.drawImage(mc, 0, 0, pw, ph);
    x.restore();
    return c;
}
/** A coverage at most `long` pixels on its long side (area average), for
 *  shaping the thumbnails quickly; the mask itself is shaped at full size. */
function _smallCoverage(cov, w, h, long) {
    const k = Math.max(1, Math.ceil(Math.max(w, h) / long));
    const sw = Math.ceil(w / k), sh = Math.ceil(h / k), out = new Uint8Array(sw * sh);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        let sum = 0, n = 0;
        for (let yy = y * k; yy < Math.min(h, y * k + k); yy++)
            for (let xx = x * k; xx < Math.min(w, x * k + k); xx++) { sum += cov[yy * w + xx]; n++; }
        out[y * sw + x] = Math.round(sum / n);
    }
    return { cov: out, w: sw, h: sh, k };
}
// Grow and Feather as last chosen, kept while Studio is open.
// and the preview on show (M2b: one large preview, switched).
const _wordMaskShape = { grow: 0, feather: 0, view: "object" };
function _openWordMaskDialog(opts = {}) {
    const L = C.activeLayer();
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay word-mask-overlay";
    const box = document.createElement("div");
    box.className = "modal-box word-mask-box";
    const title = document.createElement("h3");
    title.textContent = _i18n("mask.word.title", "Mask from words");
    const note = document.createElement("p");
    note.className = "word-mask-note";
    // The picture's slow part (MobileSAM reading it, then every word's
    // object) runs in the background from the moment the words arrive; this
    // bar shows it (the owner, 2026-10-15).
    const loading = document.createElement("div");
    loading.className = "word-mask-loading";
    loading.hidden = true;
    const loadingText = document.createElement("span");
    const loadingBar = document.createElement("div");
    loadingBar.className = "word-mask-loading-bar";
    const loadingFill = document.createElement("div");
    loadingFill.className = "word-mask-loading-fill";
    loadingBar.append(loadingFill);
    loading.append(loadingText, loadingBar);
    const body = document.createElement("div");
    body.className = "word-mask-body";
    const words = document.createElement("div");
    words.className = "word-mask-words";
    const right = document.createElement("div");
    right.className = "word-mask-right";
    // One large preview, switched between the three (the owner, 2026-10-15:
    // three side by side stayed too small to judge an edge).
    const views = document.createElement("div");
    views.className = "word-mask-views";
    views.setAttribute("role", "tablist");
    const viewButtons = _WORD_PREVIEWS.map(([key, label, hint]) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "word-mask-view"; b.dataset.view = key;
        b.setAttribute("role", "tab"); b.title = hint;
        const name = document.createElement("span"); name.textContent = label;
        const pct = document.createElement("span"); pct.className = "word-mask-pct";
        b.append(name, pct);
        b.addEventListener("click", () => { _wordMaskShape.view = key; reshape(); });
        return b;
    });
    views.append(...viewButtons);
    // S4: step through SAM's shapes (larger / smaller part), or click the
    // picture to make Object the thing there; the words still drive Area and
    // Everything else.
    const partsRow = document.createElement("div");
    partsRow.className = "word-mask-parts";
    const larger = document.createElement("button");
    larger.type = "button"; larger.className = "ar-btn"; larger.textContent = _i18n("mask.word.larger", "◂ Larger part");
    const smaller = document.createElement("button");
    smaller.type = "button"; smaller.className = "ar-btn"; smaller.textContent = _i18n("mask.word.smaller", "Smaller part ▸");
    const partsText = document.createElement("span");
    partsText.className = "word-mask-parts-text";
    const backToWord = document.createElement("button");
    backToWord.type = "button"; backToWord.className = "ar-btn"; backToWord.textContent = _i18n("mask.word.backToWord", "Back to the word");
    partsRow.append(larger, partsText, smaller, backToWord);
    const stage = document.createElement("div");
    stage.className = "word-mask-stage";
    const makeRow = document.createElement("div");
    makeRow.className = "word-mask-make-row";
    const method = document.createElement("span");
    method.className = "word-mask-method";
    const makeButton = document.createElement("button");
    makeButton.type = "button"; makeButton.className = "ar-btn primary word-mask-make";
    makeButton.textContent = _i18n("mask.word.make", "Make mask");
    makeButton.addEventListener("click", () => {
        const t = shown && shown.tiles.find(x => x.key === _wordMaskShape.view);
        if (t) make(t);
    });
    makeRow.append(method, makeButton);
    // Grow (negative shrinks) and Feather, in the picture's pixels (M2b).
    const shape = document.createElement("div");
    shape.className = "word-mask-shape";
    const slider = (label, key, min, max) => {
        const row = document.createElement("label");
        row.className = "word-mask-slider";
        const name = document.createElement("span"); name.textContent = label;
        const input = document.createElement("input");
        input.type = "range"; input.min = String(min); input.max = String(max); input.step = "1";
        input.value = String(_wordMaskShape[key]);
        input.dataset.shape = key;
        const value = document.createElement("span"); value.className = "word-mask-value";
        const showValue = () => { value.textContent = input.value + " px"; };
        showValue();
        input.addEventListener("input", () => { _wordMaskShape[key] = Number(input.value); showValue(); reshapeSoon(); });
        row.append(name, input, value);
        return row;
    };
    shape.append(slider(_i18n("mask.word.grow", "Grow"), "grow", -32, 64), slider(_i18n("mask.word.feather", "Feather"), "feather", 0, 64));
    for (const el of [views, makeRow, shape, partsRow]) el.hidden = true;
    right.append(views, partsRow, stage, shape, makeRow);
    body.append(words, right);
    const help = document.createElement("p");
    help.className = "word-mask-help";
    help.textContent = _i18n("mask.word.help", "Click words to build one mask from several (a woman and her dress); click a word "
        + "again to take it out. Parts the word's map covers whole (a filament in a bulb) come out as "
        + "the whole; mist, dusk and night stay diffuse with every method.");
    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const cancel = document.createElement("button");
    cancel.className = "ar-btn"; cancel.textContent = _i18n("dialog.cancel", "Cancel");
    actions.append(cancel);
    box.append(title, note, loading, body, help, actions);
    overlay.append(box);
    const close = () => overlay.remove();
    cancel.addEventListener("click", close);
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    overlay.addEventListener("keydown", e => { if (e.key === "Escape") close(); e.stopPropagation(); });
    document.body.append(overlay);
    const say = (text) => { note.textContent = text; };

    if (!L || L.type === "adjustment" || !L.source) {
        say("This layer has no word data: it was not placed from a Studio picture.");
        body.remove(); help.remove();
        return;
    }
    const layerId = L.id, digest = L.source.content_hash;
    const stale = !C.layerSourceFresh(L);
    const staleText = "This layer has been edited since the picture was made; the mask may not line up.";
    const intro = (stale ? staleText + " " : "") + "Choose words of “" + L.name + "”'s picture.";
    let picture = "";
    const identity = (m) => m && m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
    async function ask(extra) {
        let data = await _wordMaskRequest({ content_hash: digest, ...extra, image_b64: picture || undefined });
        // An unsaved output: the layer IS the picture when it is unchanged and
        // unmoved, so its pixels may stand in (the server checks the hash).
        if (!data.available && data.need_picture && !picture && !stale && identity(L.source.matrix)
                && S.W === L.source.width && S.H === L.source.height) {
            picture = L.canvas.toDataURL("image/png");
            data = await _wordMaskRequest({ content_hash: digest, ...extra, image_b64: picture });
        }
        return data;
    }
    say("Reading the picture's words…");
    ask({}).then(data => {
        if (!data.available) { say(data.message || "This picture has no word data."); body.remove(); return; }
        say(intro);
        track(data.progress);
        const top = Math.max(1, ...data.words.map(w => w.strength));
        for (const w of data.words) {
            const b = document.createElement("button");
            b.className = "word-mask-word"; b.type = "button";
            b.dataset.word = w.word;
            const name = document.createElement("span"); name.textContent = w.word;
            const bar = document.createElement("span"); bar.className = "word-mask-bar";
            const fill = document.createElement("span"); fill.className = "word-mask-fill";
            fill.style.width = Math.round(Math.min(1, w.strength / top) * 100) + "%";
            bar.append(fill); b.append(name, bar);
            b.addEventListener("click", () => toggle(w.word));
            words.append(b);
        }
        // Words asked for by the caller (the Gallery's Make mask…), if the
        // picture has them.
        for (const w of opts.words || []) {
            if (data.words.some(x => x.word === w) && !selected.includes(w)) toggle(w);
        }
    }).catch(e => { say("Word data could not be read: " + e.message); body.remove(); });

    // Poll the preparation until it is ready (or the dialog closes).
    function showProgress(p) {
        const ready = !p || p.stage === "ready" || p.stage === "error" || !(p.total > 0);
        loading.hidden = ready;
        if (ready) return;
        const pct = Math.round(100 * (p.done || 0) / p.total);
        loadingFill.style.width = pct + "%";
        loadingText.textContent = (p.stage === "words"
            ? "Finding the picture's objects… " + p.done + " / " + (p.total - 1)
            : "Reading the picture…") + " " + pct + "%";
    }
    function track(p) {
        showProgress(p);
        if (!p || p.stage === "ready" || p.stage === "error") return;
        setTimeout(async () => {
            if (!overlay.isConnected) return;
            let next = null;
            try { next = await _wordMaskRequest({ content_hash: digest, progress: true }); } catch (_) {}
            if (next && next.available) track(next); else showProgress(null);
        }, 300);
    }

    // The words chosen, in the order clicked; the previews show them together
    // (the owner, 2026-10-15: build one mask from several words).
    const selected = [];
    let asking = 0, shown = null;
    let partStep = 0, clickPoint = null;          // S4
    larger.addEventListener("click", () => { partStep--; show(); });
    smaller.addEventListener("click", () => { partStep++; show(); });
    backToWord.addEventListener("click", () => { clickPoint = null; partStep = 0; show(); });
    function toggle(word) {
        partStep = 0; clickPoint = null;
        const i = selected.indexOf(word);
        if (i >= 0) selected.splice(i, 1); else selected.push(word);
        words.querySelectorAll(".word-mask-word").forEach(x => x.classList.toggle("active", selected.includes(x.dataset.word)));
        show();
    }
    async function show() {
        const mine = ++asking;
        if (!selected.length) { shown = null; reshape(); say(intro); return; }
        const name = selected.join(" + ");
        say("Making the masks for “" + name + "”… (a picture's first word takes a few seconds)");
        let data;
        const extra = { words: selected.slice() };
        if (partStep) extra.part = partStep;
        if (clickPoint) extra.point = clickPoint;
        try { data = await ask(extra); } catch (e) { say("The masks could not be made: " + e.message); return; }
        if (mine !== asking) return;
        if (!data.available) { say(data.message || "No masks for those words."); return; }
        const pw = data.width, ph = data.height, tiles = [];
        for (const [key, label, hint] of _WORD_PREVIEWS) {
            const p = data.previews[key];
            let cov;
            try { cov = await _decodeGreyPng(p.png, pw, ph); } catch (_) { continue; }
            if (mine !== asking) return;
            tiles.push({ key, label, hint, p, cov, small: _smallCoverage(cov, pw, ph, 512) });
        }
        const parts = data.previews.object && data.previews.object.parts;
        // Keep the step inside what the server has (it clamps; follow it).
        if (parts) partStep = parts.index - parts.default;
        shown = { name, words: data.words || selected.slice(), family: data.family, pw, ph, tiles, parts };
        say(intro);
        reshape();
    }
    // The shaped coverage of a preview (on its small copy) and its share.
    function shaped(t) {
        const k = t.small.k;
        const cov = C.shapeCoverage(t.small.cov, t.small.w, t.small.h, _wordMaskShape.grow / k, _wordMaskShape.feather / k);
        let sum = 0; for (let i = 0; i < cov.length; i++) sum += cov[i];
        return { cov, pct: sum / (cov.length * 255) * 100 };
    }
    // The preview on show, as large as the space beside the words allows,
    // with the current Grow and Feather; each switch shows its own share.
    function reshape() {
        for (const el of [views, makeRow, shape]) el.hidden = !shown;
        if (!shown) { stage.replaceChildren(); return; }
        const { pw, ph } = shown;
        const t = shown.tiles.find(x => x.key === _wordMaskShape.view) || shown.tiles[0];
        _wordMaskShape.view = t.key;
        for (const b of viewButtons) {
            const own = shown.tiles.find(x => x.key === b.dataset.view);
            b.classList.toggle("active", b.dataset.view === t.key);
            b.setAttribute("aria-selected", String(b.dataset.view === t.key));
            b.disabled = !own;
            b.querySelector(".word-mask-pct").textContent = own ? " · " + shaped(own).pct.toFixed(1) + "%" : "";
        }
        const fit = Math.min(stage.clientWidth || 600, window.innerHeight - 330);
        const size = Math.max(260, Math.min(1000, Math.floor(fit)));
        const view = _wordPreviewThumb(L, shaped(t).cov, t.small.w, t.small.h, pw, ph, size);
        stage.replaceChildren(view);
        method.textContent = t.hint + " — " + t.p.label;
        // S4: on Object, the shape steps and a click on the picture.
        const onObject = t.key === "object";
        const parts = shown.parts;
        partsRow.hidden = !onObject || !(parts || clickPoint);
        if (onObject && parts) {
            larger.disabled = parts.index <= 0;
            smaller.disabled = parts.index >= parts.count - 1;
            partsText.textContent = _i18n("mask.word.shapeOf", "shape {n} of {count}", { n: parts.index + 1, count: parts.count });
        }
        backToWord.hidden = !clickPoint;
        view.classList.toggle("word-mask-clickable", onObject);
        view.title = onObject ? "Click the picture to make Object the thing there" : "";
        if (onObject) view.addEventListener("click", e => {
            const r = view.getBoundingClientRect();
            const scale = view.width / Math.max(S.W, S.H);
            const dx = (e.clientX - r.left) * (view.width / r.width) / scale;
            const dy = (e.clientY - r.top) * (view.height / r.height) / scale;
            // Document -> picture pixels, through the layer's matrix.
            const m = (L.source && L.source.matrix) || [1, 0, 0, 1, 0, 0];
            const det = m[0] * m[3] - m[1] * m[2];
            if (!det) return;
            const qx = dx - m[4], qy = dy - m[5];
            const px = (m[3] * qx - m[2] * qy) / det, py = (-m[1] * qx + m[0] * qy) / det;
            if (px < 0 || py < 0 || px >= pw || py >= ph) return;
            clickPoint = [Math.round(px), Math.round(py)];
            partStep = 0;
            show();
        });
    }
    // Slider drags redraw at most once a frame.
    let pending = 0;
    function reshapeSoon() {
        if (pending) return;
        pending = requestAnimationFrame(() => { pending = 0; reshape(); });
    }
    function make(t) {
        const { pw, ph } = shown;
        const cov = C.shapeCoverage(t.cov, pw, ph, _wordMaskShape.grow, _wordMaskShape.feather);
        // A shape chosen by a click is not the word's own: its name says so (S4).
        const name = t.key === "object" && t.p.method === "object-click" ? shown.name + " (clicked)" : shown.name;
        const made = C.createWordMask(layerId, name, cov, pw, ph, {
            family: shown.family, method: t.p.method, words: shown.words,
            grow: _wordMaskShape.grow, feather: _wordMaskShape.feather,
            view: t.key, part: t.key === "object" && !clickPoint ? partStep : 0 });
        if (!made) { say("The layer is gone; the mask was not made."); return; }
        if (made.stale) window.showToast?.(staleText, "warning");
        setTool("mask");
        renderMaskPanel(); renderHistoryPanel(); _syncMaskTargetLabel(); _redraw();
        if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
        close();
    }
}

function renderLayerPanel() {
    renderMaskPanel();
    const panel = document.getElementById("layersList");
    if (!panel) return;
    panel.innerHTML = "";
    for (let i = S.layers.length - 1; i >= 0; i--) {
        const L = S.layers[i];
        const isActive = !S.editingMask && !S.regionMode && i === S.activeLayerIdx;
        const row = document.createElement("div");
        row.className = "layer-item" + (isActive ? " selected" : "");
        const layerIdx = i;

        // Thumbnail
        const thumb = document.createElement("div");
        thumb.className = "layer-thumb";
        if (L.canvas) {
            try {
                const tc = document.createElement("canvas"); tc.width = 32; tc.height = 32;
                tc.getContext("2d", { colorSpace: "srgb" }).drawImage(L.canvas, 0, 0, S.W, S.H, 0, 0, 32, 32);
                thumb.style.backgroundImage = `url(${tc.toDataURL()})`;
                thumb.style.backgroundSize = "cover";
            } catch (_) {}
        }

        // Info section
        const info = document.createElement("div");
        info.className = "layer-info";
        const nameEl = document.createElement("div");
        nameEl.className = "layer-name"; nameEl.textContent = L.name;
        // Double-click to rename. Single click bubbles up to the row
        // selection handler — that handler skips re-rendering when the
        // layer is already active, which preserves dblclick-to-rename
        // on the active layer's name.
        nameEl.addEventListener("dblclick", e => {
            e.stopPropagation();
            nameEl.contentEditable = "true"; nameEl.focus();
            const range = document.createRange(); range.selectNodeContents(nameEl);
            const sel2 = window.getSelection(); sel2.removeAllRanges(); sel2.addRange(range);
            const commit = () => {
                nameEl.contentEditable = "false";
                const n = nameEl.textContent.trim();
                if (n) L.name = n;
                renderLayerPanel();
            };
            nameEl.addEventListener("blur", commit, { once: true });
            nameEl.addEventListener("keydown", ev => {
                if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); nameEl.blur(); }
                if (ev.key === "Escape") { ev.stopPropagation(); nameEl.textContent = L.name; nameEl.blur(); }
            });
        });

        // Active layer gets interactive controls
        if (isActive && L.type === "adjustment") {
            const meta = document.createElement("div");
            meta.className = "layer-meta";
            meta.textContent = _i18n("layer.adjustment", "⚙ Adjustment");
            info.appendChild(nameEl); info.appendChild(meta);
            try {
                // Wrap the redraw callback so every adjustment-editor handler
                // invalidates the composite cache (otherwise sliders would no-op
                // after the first change because the cache would still be valid).
                row._editorRow = _buildAdjEditor(L, () => {
                    if (C.markCompositeDirty) C.markCompositeDirty();
                    _redraw();
                });
                // Tag the editor row so it visually continues the
                // selected layer's accent left-border + bg tint instead
                // of ending the selection block at the row boundary.
                if (row._editorRow) row._editorRow.classList.add("layer-editor-active");
            } catch (e) {
                console.error("[StudioUI] Adjust editor build error:", e);
            }
        } else if (isActive && L.type !== "adjustment") {
            const controls = document.createElement("div");
            controls.className = "layer-meta layer-controls";

            const blendSel = document.createElement("select");
            blendSel.className = "layer-blend-select";
            for (const [val, label] of C.ALL_BLEND_MODES) {
                const opt = document.createElement("option");
                const blendKey = "blendMode." + label.replace(/\s+(.)/g, (_, c) => c.toUpperCase()).replace(/^(.)/, (_, c) => c.toLowerCase());
                opt.value = val;
                opt.textContent = (window.I18N && window.I18N.t) ? window.I18N.t(blendKey, label) : label;
                if (val === L.blendMode) opt.selected = true;
                blendSel.appendChild(opt);
            }
            blendSel.addEventListener("click", e => e.stopPropagation());
            blendSel.addEventListener("change", () => { L.blendMode = blendSel.value; if (C.markCompositeDirty) C.markCompositeDirty(); _redraw(); });

            const opSlider = document.createElement("input");
            opSlider.type = "range"; opSlider.min = "0"; opSlider.max = "100";
            opSlider.value = Math.round(L.opacity * 100);
            opSlider.className = "layer-opacity-slider";
            opSlider.addEventListener("click", e => e.stopPropagation());
            opSlider.addEventListener("input", () => {
                L.opacity = +opSlider.value / 100;
                opLabel.textContent = Math.round(opSlider.value) + "%";
                if (C.markCompositeDirty) C.markCompositeDirty();
                _redraw();
            });

            const opLabel = document.createElement("span");
            opLabel.className = "layer-opacity-label";
            opLabel.textContent = Math.round(L.opacity * 100) + "%";

            controls.appendChild(blendSel); controls.appendChild(opSlider); controls.appendChild(opLabel);
            info.appendChild(nameEl); info.appendChild(controls);
        } else {
            const meta = document.createElement("div");
            meta.className = "layer-meta";
            if (L.type === "adjustment") {
                meta.textContent = (window.I18N && window.I18N.t) ? window.I18N.t("layer.adjustment", "⚙ Adjustment") : "⚙ Adjustment";
            } else {
                const englishBlend = C.ALL_BLEND_MODES.find(b => b[0] === L.blendMode)?.[1] || "Normal";
                // Map blend-mode display string → i18n key. The first
                // word is the canonical name; multi-word ones use camelCase.
                const blendKey = "blendMode." + englishBlend.replace(/\s+(.)/g, (_, c) => c.toUpperCase()).replace(/^(.)/, (_, c) => c.toLowerCase());
                const blendLabel = (window.I18N && window.I18N.t) ? window.I18N.t(blendKey, englishBlend) : englishBlend;
                meta.textContent = blendLabel + " · " + Math.round(L.opacity * 100) + "%";
            }
            info.appendChild(nameEl); info.appendChild(meta);
        }

        // Visibility
        const vis = document.createElement("div");
        vis.className = "layer-vis";
        vis.innerHTML = L.visible
            ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
            : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" opacity="0.3"><line x1="1" y1="1" x2="23" y2="23"/></svg>';
        vis.addEventListener("click", e => {
            e.stopPropagation(); L.visible = !L.visible;
            if (C.markCompositeDirty) C.markCompositeDirty();
            renderLayerPanel(); _redraw();
        });

        row.appendChild(thumb); row.appendChild(info); row.appendChild(vis);
        row.addEventListener("click", () => {
            const wasActive = !S.editingMask && !S.regionMode && S.activeLayerIdx === layerIdx;
            if (S.drawing) C.abortStroke();
            if (S.tool === "mask") setTool(S._maskReturnTool || "brush");
            S.editingMask = false; S.regionMode = false; S.activeLayerIdx = layerIdx;
            // Skip re-render when this row was already active so a
            // double-click on the layer name can land on the same DOM
            // node (re-rendering would destroy the element between
            // clicks and kill the rename gesture).
            if (!wasActive) renderLayerPanel();
            _redraw();
        });
        // Right-click → activate this layer first, then open the
        // flip/rotate context menu. Activate-on-contextmenu matches
        // the OS file-manager pattern users expect.
        row.addEventListener("contextmenu", e => {
            e.preventDefault();
            e.stopPropagation();
            if (S.drawing) C.abortStroke();
            if (S.tool === "mask") setTool(S._maskReturnTool || "brush");
            S.editingMask = false; S.regionMode = false; S.activeLayerIdx = layerIdx;
            renderLayerPanel();
            _showLayerCtxMenu(e.clientX, e.clientY);
        });
        panel.appendChild(row);
        if (row._editorRow) panel.appendChild(row._editorRow);
    }
}

// ========================================================================
// HISTORY PANEL
// ========================================================================
function renderHistoryPanel() {
    const panel = document.getElementById("historyList");
    if (!panel) return;
    panel.innerHTML = "";
    // Show undo stack (past actions)
    for (let i = 0; i < S.undoStack.length; i++) {
        const e = S.undoStack[i];
        const row = document.createElement("div");
        row.className = "history-item" + (i === S.undoStack.length - 1 && !S.redoStack.length ? " current" : "");
        row.textContent = e.label || "Action";
        row.addEventListener("click", () => {
            const stepsBack = S.undoStack.length - 1 - i;
            for (let s = 0; s < stepsBack; s++) C.undo();
            renderLayerPanel(); renderHistoryPanel(); _redraw();
        });
        panel.appendChild(row);
    }
    // Show redo stack (future actions, greyed out) — reversed since redoStack is LIFO
    for (let i = S.redoStack.length - 1; i >= 0; i--) {
        const e = S.redoStack[i];
        const row = document.createElement("div");
        row.className = "history-item history-redo";
        row.textContent = e.label || "Action";
        row.addEventListener("click", () => {
            const stepsForward = S.redoStack.length - i;
            for (let s = 0; s < stepsForward; s++) C.redo();
            renderLayerPanel(); renderHistoryPanel(); _redraw();
        });
        panel.appendChild(row);
    }
}

// ========================================================================
// REGION PANEL
// ========================================================================
function updateRegionVisibility() {
    const section = document.getElementById("regionSection");
    if (!section) return;
    // Show regions panel in Create mode (attention coupling) or Edit > Regional
    const show = S.studioMode === "Create" || (S.studioMode === "Edit" && S.inpaintMode === "Regional") || S.regions.length > 0;
    section.style.display = show ? "" : "none";
}

function renderRegionPanel() {
    const panel = document.getElementById("regionList");
    if (!panel) return;
    panel.innerHTML = "";
    updateRegionVisibility();
    // RG2. The method selector, only while there are regions to apply.
    const methodRow = document.getElementById("regionMethodRow");
    if (methodRow) methodRow.style.display = S.regions.length ? "" : "none";
    // RG3. Each row's slider follows the method (Weight, or Denoise for one
    // pass per region), so a change of method redraws the rows.
    const methodSelect = document.getElementById("regionMethod");
    if (methodSelect && !methodSelect.dataset.rerenders) {
        methodSelect.dataset.rerenders = "1";
        methodSelect.addEventListener("change", () => renderRegionPanel());
    }

    if (!S.regions.length) {
        const hint = document.createElement("div");
        hint.style.cssText = "font-size:10px;color:var(--text-4);padding:6px 4px;";
        hint.textContent = _i18n("canvas.regions.hint.add", "Add regions for per-area prompts.");
        panel.appendChild(hint);
        return;
    }

    for (const r of S.regions) {
        const isActive = S.regionMode && r.id === S.activeRegionId;
        const row = document.createElement("div");
        row.style.cssText = `border:1px solid ${isActive ? r.color : "var(--border)"};border-radius:6px;margin-bottom:4px;padding:6px;background:${isActive ? "rgba(124,58,237,0.06)" : "var(--bg-raised)"};cursor:pointer;`;

        // Header: color dot, name, visibility, clear, delete
        const hdr = document.createElement("div");
        hdr.style.cssText = "display:flex;gap:4px;align-items:center;margin-bottom:4px;";

        const dot = document.createElement("span");
        dot.style.cssText = `width:10px;height:10px;border-radius:50%;background:${r.color};flex-shrink:0;`;

        const nm = document.createElement("span");
        nm.style.cssText = "font-size:10px;font-weight:600;flex:1;color:var(--text-1);cursor:pointer;user-select:none;";
        nm.textContent = r.name;
        nm.title = _i18n("region.rename.hint", "Double-click to rename");
        // RN1. Double-click to rename, or the pencil button. A click on the
        // name used to bubble to the row, whose handler rebuilds the whole
        // panel: the second click of a double-click then landed on a new
        // element, so renaming never started (measured in the browser). A
        // click on the name now selects after the double-click interval, and
        // a double-click cancels that; on the selected region it does nothing.
        const startRename = () => {
            clearTimeout(pendingSelect);
            const before = r.name;
            nm.contentEditable = "true";
            nm.focus();
            const range = document.createRange();
            range.selectNodeContents(nm);
            const sel = window.getSelection();
            sel.removeAllRanges(); sel.addRange(range);
            nm.onblur = () => {
                nm.onblur = null;
                nm.contentEditable = "false";
                r.name = nm.textContent.trim().slice(0, 60) || before;
                nm.textContent = r.name;
            };
            nm.onkeydown = e => {
                e.stopPropagation();
                if (e.key === "Enter") { e.preventDefault(); nm.blur(); }
                else if (e.key === "Escape") { e.preventDefault(); nm.textContent = before; nm.blur(); }
            };
        };
        let pendingSelect = null;
        nm.addEventListener("click", e => {
            e.stopPropagation();
            if (nm.isContentEditable || (S.activeRegionId === r.id && S.regionMode)) return;
            clearTimeout(pendingSelect);
            pendingSelect = setTimeout(() => row.click(), 300);
        });
        nm.addEventListener("dblclick", e => { e.stopPropagation(); startRename(); });

        const renBtn = document.createElement("button");
        renBtn.style.cssText = "font-size:9px;padding:1px 4px;background:none;border:1px solid var(--border);border-radius:3px;color:var(--text-3);cursor:pointer;";
        renBtn.textContent = "✎";
        renBtn.title = _i18n("region.rename.tooltip", "Rename region");
        renBtn.setAttribute("aria-label", renBtn.title);
        renBtn.addEventListener("click", e => { e.stopPropagation(); startRename(); });

        const eyeBtn = document.createElement("button");
        eyeBtn.style.cssText = "font-size:10px;padding:1px 4px;background:none;border:1px solid var(--border);border-radius:3px;color:var(--text-3);cursor:pointer;";
        eyeBtn.textContent = r.visible ? "👁" : "—";
        eyeBtn.addEventListener("click", e => { e.stopPropagation(); r.visible = !r.visible; renderRegionPanel(); _redraw(); });

        const clrBtn = document.createElement("button");
        clrBtn.style.cssText = "font-size:9px;padding:1px 4px;background:none;border:1px solid var(--border);border-radius:3px;color:var(--text-3);cursor:pointer;";
        clrBtn.textContent = "⌫";
        clrBtn.title = _i18n("region.clear.tooltip", "Clear region mask");
        clrBtn.addEventListener("click", e => { e.stopPropagation(); C.clearRegion(r.id); _redraw(); });

        const delBtn = document.createElement("button");
        delBtn.style.cssText = "font-size:9px;padding:1px 4px;background:none;border:1px solid var(--border);border-radius:3px;color:var(--red);cursor:pointer;";
        delBtn.textContent = "✕";
        delBtn.addEventListener("click", e => { e.stopPropagation(); C.deleteRegion(r.id); renderRegionPanel(); _redraw(); });

        // Bracket-balance indicator for this region's prompts (informational
        // only; one glyph per row covers prompt + negative)
        const balEl = document.createElement("span");
        balEl.className = "region-bracket-balance";
        balEl.textContent = "⚠";
        balEl.style.cssText = "display:none;font-size:10px;color:var(--amber);cursor:help;flex-shrink:0;user-select:none;";
        const updateBal = () => {
            const issues = window.StudioPromptQoL?.bracketIssues?.((r.prompt || "") + "\n" + (r.negPrompt || "")) || [];
            balEl.style.display = issues.length ? "" : "none";
            if (issues.length) {
                balEl.title = window.I18N?.t
                    ? window.I18N.t("prompt.bracketUnbalanced", "Unbalanced brackets: {pairs}", { pairs: issues.join("  ") })
                    : "Unbalanced brackets: " + issues.join("  ");
            }
        };

        hdr.appendChild(dot); hdr.appendChild(nm); hdr.appendChild(balEl); hdr.appendChild(renBtn); hdr.appendChild(eyeBtn); hdr.appendChild(clrBtn); hdr.appendChild(delBtn);

        // Prompt textarea
        const prompt = document.createElement("textarea");
        prompt.className = "region-prompt";
        prompt.value = r.prompt;
        prompt.placeholder = "Region prompt...";
        prompt.style.cssText = "width:100%;font-size:10px;background:var(--bg-surface);color:var(--text-1);border:1px solid var(--border);border-radius:3px;padding:3px 5px;box-sizing:border-box;resize:vertical;min-height:32px;max-height:72px;font-family:var(--font);";
        prompt.addEventListener("click", e => e.stopPropagation());
        prompt.addEventListener("input", () => { r.prompt = prompt.value; updateBal(); });
        prompt.addEventListener("keydown", e => e.stopPropagation());
        window.TagComplete?.attach?.(prompt);

        // Negative prompt
        const neg = document.createElement("textarea");
        neg.className = "region-prompt";
        neg.value = r.negPrompt;
        neg.placeholder = "Negative (optional)...";
        neg.style.cssText = "width:100%;font-size:10px;background:var(--bg-surface);color:var(--text-4);border:1px solid var(--border);border-radius:3px;padding:3px 5px;box-sizing:border-box;resize:vertical;min-height:22px;max-height:50px;font-family:var(--font);margin-top:3px;";
        neg.addEventListener("click", e => e.stopPropagation());
        neg.addEventListener("input", () => { r.negPrompt = neg.value; updateBal(); });
        neg.addEventListener("keydown", e => e.stopPropagation());
        window.TagComplete?.attach?.(neg);
        updateBal();

        // Contextual slider: Weight (attention couple) or Denoise (regional inpaint).
        // RG3: Studio has no Edit mode; the Regions panel's "One pass per
        // region" method is the Extension's Edit-mode Regional.
        const isEditRegional = S.studioMode === "Edit"
            || document.getElementById("regionMethod")?.value === "per_region";
        const denRow = document.createElement("div");
        denRow.style.cssText = "display:flex;align-items:center;gap:4px;margin-top:3px;";
        const denLbl = document.createElement("span");
        denLbl.style.cssText = "font-size:9px;color:var(--text-4);white-space:nowrap;";
        denLbl.textContent = isEditRegional ? "Denoise:" : "Weight:";
        const denSlider = document.createElement("input");
        denSlider.type = "range";
        if (isEditRegional) {
            denSlider.min = "10"; denSlider.max = "100"; denSlider.step = "5";
            denSlider.value = Math.round(r.denoising * 100);
        } else {
            denSlider.min = "25"; denSlider.max = "200"; denSlider.step = "5";
            denSlider.value = Math.round((r.weight || 1.0) * 100);
        }
        denSlider.style.cssText = `flex:1;height:3px;accent-color:${r.color};`;
        denSlider.addEventListener("click", e => e.stopPropagation());
        const denVal = document.createElement("span");
        denVal.style.cssText = "font-size:9px;color:var(--text-2);min-width:28px;text-align:right;";
        denVal.textContent = isEditRegional ? r.denoising.toFixed(2) : (r.weight || 1.0).toFixed(2);
        denSlider.addEventListener("input", () => {
            if (isEditRegional) {
                r.denoising = +denSlider.value / 100;
                denVal.textContent = r.denoising.toFixed(2);
            } else {
                r.weight = +denSlider.value / 100;
                denVal.textContent = r.weight.toFixed(2);
            }
        });
        denRow.appendChild(denLbl); denRow.appendChild(denSlider); denRow.appendChild(denVal);

        // RL1. The region's own LoRAs (owner, 2026-11-09: "a character that
        // needs one in a specific section"). Chips with a weight each, added
        // from the LoRA browser. After the picture is made the engine
        // repaints this region with them, at the strength below; a tag typed
        // into the region's prompt counts the same.
        if (!Array.isArray(r.loras)) r.loras = [];
        const loraRow = document.createElement("div");
        loraRow.className = "region-loras";
        loraRow.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:3px;margin-top:3px;";
        for (const item of r.loras) {
            const chip = document.createElement("span");
            chip.className = "region-lora-chip";
            chip.style.cssText = "display:inline-flex;align-items:center;gap:3px;max-width:100%;font-size:9px;padding:1px 4px;border:1px solid var(--border);border-radius:9px;background:var(--bg-surface);color:var(--text-2);";
            chip.addEventListener("click", e => e.stopPropagation());
            const label = document.createElement("span");
            label.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:110px;";
            label.textContent = String(item.name || "").replace(/\.(safetensors|ckpt|pt|pth|bin)$/i, "");
            label.title = item.name;
            const weight = document.createElement("input");
            weight.type = "number"; weight.min = "-10"; weight.max = "10"; weight.step = "0.05";
            weight.value = String(item.weight);
            weight.title = _i18n("region.loras.weight.tooltip", "LoRA weight");
            weight.setAttribute("aria-label", weight.title);
            weight.style.cssText = "width:42px;font-size:9px;padding:0 2px;background:var(--bg-raised);color:var(--text-1);border:1px solid var(--border);border-radius:3px;";
            weight.addEventListener("click", e => e.stopPropagation());
            weight.addEventListener("keydown", e => e.stopPropagation());
            weight.addEventListener("input", () => {
                const value = parseFloat(weight.value);
                if (isFinite(value)) item.weight = Math.round(Math.min(10, Math.max(-10, value)) * 100) / 100;
            });
            const drop = document.createElement("button");
            drop.style.cssText = "font-size:9px;padding:0 3px;background:none;border:none;color:var(--text-3);cursor:pointer;";
            drop.textContent = "✕";
            drop.title = _i18n("region.loras.remove.tooltip", "Remove this LoRA from the region");
            drop.setAttribute("aria-label", drop.title);
            drop.addEventListener("click", e => {
                e.stopPropagation();
                r.loras = r.loras.filter(other => other !== item);
                renderRegionPanel();
            });
            chip.appendChild(label); chip.appendChild(weight); chip.appendChild(drop);
            loraRow.appendChild(chip);
        }
        const addLora = document.createElement("button");
        addLora.className = "region-lora-add";
        addLora.style.cssText = "font-size:9px;padding:1px 5px;background:none;border:1px dashed var(--border);border-radius:9px;color:var(--text-3);cursor:pointer;";
        addLora.textContent = _i18n("region.loras.add", "+ LoRA");
        addLora.title = _i18n("region.loras.add.tooltip", "Add a LoRA that acts on this region only");
        addLora.addEventListener("click", e => {
            e.stopPropagation();
            if (!window.LoraBrowser?.openPick) return;
            window.LoraBrowser.openPick((lora, picked) => {
                const name = String((lora && lora.name) || lora || "").split("/").pop();
                if (!name) return;
                if (r.loras.some(other => other.name === name)) {
                    window.showToast?.(window.I18N?.t
                        ? window.I18N.t("region.loras.already", "{name} is already on this region", { name })
                        : name + " is already on this region", "info");
                    return;
                }
                const value = typeof picked === "number" ? picked
                    : (lora && lora.preferred_weight > 0 ? lora.preferred_weight : 1.0);
                r.loras.push({ name, weight: Math.round(value * 100) / 100 });
                renderRegionPanel();
            });
        });
        loraRow.appendChild(addLora);

        // The LoRA pass's strength: the region's Denoise. "One pass per
        // region" already shows that slider above, and its pass IS the LoRA's.
        const hasLora = () => r.loras.length > 0 || /<(?:lora|lyco):[^<>]+>/i.test(r.prompt || "");
        const loraDen = document.createElement("div");
        loraDen.className = "region-lora-strength";
        loraDen.style.cssText = "align-items:center;gap:4px;margin-top:3px;";
        loraDen.title = _i18n("region.loras.denoise.tooltip",
            "After the picture is made, this region is repainted with its LoRAs. Higher changes more of it.");
        const loraDenLbl = document.createElement("span");
        loraDenLbl.style.cssText = "font-size:9px;color:var(--text-4);white-space:nowrap;";
        loraDenLbl.textContent = _i18n("region.loras.denoise", "LoRA pass:");
        const loraDenSlider = document.createElement("input");
        loraDenSlider.type = "range"; loraDenSlider.min = "10"; loraDenSlider.max = "100"; loraDenSlider.step = "5";
        loraDenSlider.value = Math.round((isFinite(r.denoising) ? r.denoising : 0.55) * 100);
        loraDenSlider.setAttribute("aria-label", loraDen.title);
        loraDenSlider.style.cssText = `flex:1;height:3px;accent-color:${r.color};`;
        loraDenSlider.addEventListener("click", e => e.stopPropagation());
        const loraDenVal = document.createElement("span");
        loraDenVal.style.cssText = "font-size:9px;color:var(--text-2);min-width:28px;text-align:right;";
        loraDenVal.textContent = (isFinite(r.denoising) ? r.denoising : 0.55).toFixed(2);
        loraDenSlider.addEventListener("input", () => {
            r.denoising = +loraDenSlider.value / 100;
            loraDenVal.textContent = r.denoising.toFixed(2);
        });
        loraDen.appendChild(loraDenLbl); loraDen.appendChild(loraDenSlider); loraDen.appendChild(loraDenVal);
        const syncLoraDen = () => { loraDen.style.display = (!isEditRegional && hasLora()) ? "flex" : "none"; };
        syncLoraDen();
        prompt.addEventListener("input", syncLoraDen);

        row.appendChild(hdr); row.appendChild(prompt); row.appendChild(neg); row.appendChild(denRow);
        row.appendChild(loraRow); row.appendChild(loraDen);

        // Click row to select/deselect region (toggle)
        row.addEventListener("click", () => {
            if (S.drawing) C.abortStroke();
            if (S.activeRegionId === r.id && S.regionMode) {
                // Already selected — deselect
                S.activeRegionId = null;
                S.regionMode = false;
            } else {
                if (S.tool === "mask") setTool("brush");
                // Select this region and enter paint mode
                S.activeRegionId = r.id;
                S.regionMode = true;
            }
            renderRegionPanel(); _redraw();
        });

        panel.appendChild(row);
    }

    // Hint text
    const hint = document.createElement("div");
    hint.style.cssText = "font-size:9px;color:var(--text-4);padding:3px 0;line-height:1.4;";
    // RG4. The Edit-mode branch that said regions are not sent is gone: they
    // are sent (RG2), and Studio's page never enters Edit mode.
    if (S.regionMode) {
        hint.textContent = _i18n("canvas.regions.hint.paint", "Paint regions for different characters/areas. Main prompt = scene.");
    } else {
        hint.textContent = _i18n("canvas.regions.hint.enable", "Enable Paint mode to draw region masks on canvas.");
    }
    panel.appendChild(hint);
}

// SR2-1. A held airbrush builds with no pointer events to redraw on; without
// this the owner saw the build "only after releasing the click".
C.onAirbrushDeposit = () => _redraw();

// Wire undo/redo callback
C.onUndoRedo = () => {
    const prevW = S.W, prevH = S.H;
    // S6: a selection step may have come back, or gone.
    if (S.selection.active) startMarchingAnts(); else stopMarchingAnts();
    renderLayerPanel(); renderHistoryPanel();
    // Structural undo may change canvas dimensions — sync everything
    var wEl = document.getElementById("paramWidth");
    var hEl = document.getElementById("paramHeight");
    if (wEl && parseInt(wEl.value) !== S.W) wEl.value = S.W;
    if (hEl && parseInt(hEl.value) !== S.H) hEl.value = S.H;
    if (window.StatusBar) window.StatusBar.setDimensions(S.W, S.H);
    syncCanvasToViewport();
    // Only refit if canvas dimensions actually changed — preserve user's zoom/pan otherwise
    if (S.W !== prevW || S.H !== prevH) C.zoomFit();
    _redraw();
};

// ========================================================================
// KEYBOARD SHORTCUTS
// ========================================================================
let _spaceDown = false;

// ── Layer helper functions (shared by buttons + shortcuts) ──

function _addLayer() {
    const C = window.StudioCore, S = C.state;
    C.saveStructuralUndo("Add layer");
    const L = C.makeLayer("Layer " + S.layers.length, "paint");
    S.layers.splice(S.activeLayerIdx + 1, 0, L);
    S.activeLayerIdx++;
    renderLayerPanel(); renderHistoryPanel(); _redraw();
    window.Education?.maybeShowTip?.("layers");
}

function _duplicateLayer() {
    const C = window.StudioCore, S = C.state;
    const src = C.activeLayer(); if (!src || !src.canvas) return;
    C.saveStructuralUndo("Duplicate layer");
    const L = C.makeLayer(src.name + " copy", src.type);
    L.ctx.drawImage(src.canvas, 0, 0);
    L.opacity = src.opacity; L.blendMode = src.blendMode;
    if (src.type === "adjustment") L.adjustParams = { ...src.adjustParams };
    S.layers.splice(S.activeLayerIdx + 1, 0, L);
    S.activeLayerIdx++;
    renderLayerPanel(); renderHistoryPanel(); _redraw();
}

function _mergeDown() {
    const C = window.StudioCore, S = C.state;
    if (S.activeLayerIdx <= 0) return;
    const top = S.layers[S.activeLayerIdx];
    const bot = S.layers[S.activeLayerIdx - 1];
    if (!top.canvas || !bot.canvas) return;
    C.saveStructuralUndo("Merge down");
    bot.ctx.globalCompositeOperation = top.blendMode || "source-over";
    bot.ctx.globalAlpha = top.opacity;
    bot.ctx.drawImage(top.canvas, 0, 0);
    bot.ctx.globalCompositeOperation = "source-over";
    bot.ctx.globalAlpha = 1;
    S.layers.splice(S.activeLayerIdx, 1);
    S.activeLayerIdx--;
    renderLayerPanel(); renderHistoryPanel(); _redraw();
}

function _flattenVisible() {
    const C = window.StudioCore, S = C.state;
    if (S.layers.length <= 1) return;
    C.saveStructuralUndo("Flatten visible");
    const flat = C.makeLayer("Flattened", "paint");
    // Composite all visible layers onto flat
    for (const L of S.layers) {
        if (!L.visible) continue;
        if (L.type === "adjustment") { C._applyAdjustment(flat.ctx, S.W, S.H, L); continue; }
        flat.ctx.globalCompositeOperation = L.blendMode || "source-over";
        flat.ctx.globalAlpha = L.opacity;
        flat.ctx.drawImage(L.canvas, 0, 0);
    }
    flat.ctx.globalCompositeOperation = "source-over";
    flat.ctx.globalAlpha = 1;
    S.layers = [flat];
    S.activeLayerIdx = 0;
    renderLayerPanel(); renderHistoryPanel(); _redraw();
}

// ── Canvas Context Menu ─────────────────────────────────

let _ctxMenu = null;
let _ctxMenuJustClosed = false;

function _createCtxMenu() {
    if (_ctxMenu) return _ctxMenu;
    const el = document.createElement("div");
    el.className = "studio-ctx-menu";
    el.style.cssText = `
        display:none; position:fixed; z-index:9999;
        background:var(--bg-surface, #1a1a2e); border:1px solid var(--border, #333);
        border-radius:6px; box-shadow:0 8px 24px rgba(0,0,0,0.6);
        min-width:180px; padding:4px 0;
        font-family:var(--font, sans-serif); font-size:11px;
        color:var(--text-2, #ccc);
    `;
    document.body.appendChild(el);
    _ctxMenu = el;
    // Close on any click outside
    document.addEventListener("pointerdown", e => {
        if (_ctxMenu && _ctxMenu.style.display !== "none" && !_ctxMenu.contains(e.target)) {
            _hideCtxMenu();
            _ctxMenuJustClosed = true;
            setTimeout(() => { _ctxMenuJustClosed = false; }, 50);
        }
    });
    return el;
}

function _hideCtxMenu() {
    if (_ctxMenu) _ctxMenu.style.display = "none";
}

// CT10 Smart Patch (Evidence/canvas-ct10/SOURCE_REVIEW.md): a refusal is
// said, never silent.
function _smartPatchSaid(result) {
    if (!result || result.changed || !window.showToast) return;
    if (result.reason === "large") showToast("Smart Patch: that area is too large -- patch it in smaller pieces.", "info");
    else if (result.reason === "mask") showToast("Smart Patch works on a layer, not on a mask or Regions.", "info");
}
/** Right-click › Smart Patch: fill the selection from the picture around it. */
function _smartPatchSelection() {
    const C = window.StudioCore, S = C.state;
    if (!S.selection?.active || !S.selection.mask) return;
    if (!C.noteStrokeUndo("Smart Patch")) return;
    const result = C.smartPatch(S.selection.mask);
    C.clearStrokeUndo();
    _smartPatchSaid(result);
    renderHistoryPanel(); _redraw();
}

function _showCtxMenu(x, y) {
    const C = window.StudioCore, S = C.state;
    const menu = _createCtxMenu();
    const hasSel = S.selection?.active;

    const items = [
        { label: _i18n("ctx.selectAll", "Select All"), shortcut: "Ctrl+A", action: () => { C.selectionStep("Select: All", () => C.selectionAll()); startMarchingAnts(); renderHistoryPanel(); _redraw(); } },
        hasSel ? { label: _i18n("ctx.deselect", "Deselect"), shortcut: "Ctrl+D", action: () => { C.selectionStep("Select: Deselect", () => C.selectionClear()); stopMarchingAnts(); renderHistoryPanel(); _redraw(); } } : null,
        hasSel ? { label: _i18n("ctx.invertSelection", "Invert Selection"), shortcut: "Ctrl+Shift+I", action: () => { C.selectionStep("Select: Invert", () => C.selectionInvert()); renderHistoryPanel(); _redraw(); } } : null,
        hasSel ? { label: _i18n("ctx.featherSelection", "Feather Selection…"), action: () => _adjustSelection("feather") } : null,
        hasSel ? { label: _i18n("ctx.growSelection", "Grow Selection…"), action: () => _adjustSelection("grow") } : null,
        hasSel ? { label: _i18n("ctx.shrinkSelection", "Shrink Selection…"), action: () => _adjustSelection("shrink") } : null,
        hasSel ? { label: _i18n("ctx.smartPatch", "Smart Patch"), action: _smartPatchSelection } : null,
        { type: "sep" },
        hasSel ? { label: _i18n("ctx.copy", "Copy"), shortcut: "Ctrl+C", action: () => { C.selectionCopy(); } } : null,
        hasSel ? { label: _i18n("ctx.cut", "Cut"), shortcut: "Ctrl+X", action: () => { C.selectionCut(); _redraw(); } } : null,
        S.clipboard ? { label: _i18n("ctx.paste", "Paste"), shortcut: "Ctrl+V", action: () => { C.selectionPaste(); renderLayerPanel(); _redraw(); } } : null,
        hasSel ? { label: _i18n("ctx.delete", "Delete"), shortcut: "Del", action: () => { C.saveUndo("Delete"); C.selectionDelete(); _redraw(); } } : null,
        { type: "sep" },
        { label: _i18n("ctx.newLayer", "New Layer"), shortcut: "Ctrl+Shift+N", action: _addLayer },
        { label: _i18n("ctx.duplicateLayer", "Duplicate Layer"), shortcut: "Ctrl+J", action: _duplicateLayer },
        { label: _i18n("ctx.mergeDown", "Merge Down"), shortcut: "Ctrl+E", action: _mergeDown },
        { label: _i18n("ctx.flattenVisible", "Flatten Visible"), shortcut: "Ctrl+Shift+E", action: _flattenVisible },
        { label: _i18n("ctx.canvasSize", "Canvas Size…"), action: _openCanvasSizeDialog },
        { label: _i18n("ctx.outpaint", "Outpaint…"), action: _openOutpaintDialog },
        { type: "sep" },
        { label: _i18n("ctx.zoomToFit", "Zoom to Fit"), shortcut: "F", action: () => { C.zoomFit(); updateStatus(); _redraw(); } },
        { type: "sep" },
        { label: _i18n("ctx.openInNewTab", "Open in New Tab"), action: _ctxOpenCanvasInNewTab },
        { label: _i18n("ctx.savePng", "Save as PNG"), action: () => _ctxSaveCanvas("png") },
        { label: _i18n("ctx.saveJpeg", "Save as JPEG"), action: () => _ctxSaveCanvas("jpeg") },
        { label: _i18n("ctx.saveWebp", "Save as WebP"), action: () => _ctxSaveCanvas("webp") },
        { label: _i18n("ctx.savePsd", "Save as PSD (layers)"), action: () => savePSD() },
    ].filter(Boolean);

    menu.innerHTML = items.map(item => {
        if (item.type === "sep") return `<div style="height:1px;background:var(--border-subtle,#222);margin:3px 0;"></div>`;
        return `<div class="ctx-menu-item" style="padding:5px 12px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:16px;">
            <span>${item.label}</span>
            ${item.shortcut ? `<span style="color:var(--text-4,#666);font-size:10px;font-family:var(--mono,monospace);">${item.shortcut}</span>` : ""}
        </div>`;
    }).join("");

    // Bind click handlers
    const menuItems = menu.querySelectorAll(".ctx-menu-item");
    let actionIdx = 0;
    for (const item of items) {
        if (item.type === "sep") continue;
        const el = menuItems[actionIdx++];
        if (el) {
            el.addEventListener("click", () => { _hideCtxMenu(); item.action(); });
            el.addEventListener("mouseenter", () => el.style.background = "var(--accent-dim, #333)");
            el.addEventListener("mouseleave", () => el.style.background = "transparent");
        }
    }

    // Position (keep on screen)
    menu.style.left = Math.min(x, window.innerWidth - 200) + "px";
    menu.style.top = Math.min(y, window.innerHeight - 400) + "px";
    menu.style.display = "block";
}

// Right-click menu shown when the user contextmenus a layer row in
// the panel. Targets the active layer; the row's click handler also
// activates the layer first when called via the row binding below.
function _showLayerCtxMenu(x, y) {
    const C = window.StudioCore, S = C.state;
    const L = C.activeLayer();
    const isAdjust = L && L.type === "adjustment";
    const menu = _createCtxMenu();

    const items = [
        { label: _i18n("layerCtx.flipH", "Flip Horizontal"), shortcut: "Ctrl+Shift+H", action: () => _safeFlipLayer({ horizontal: true }), disabled: isAdjust },
        { label: _i18n("layerCtx.flipV", "Flip Vertical"),   shortcut: "Ctrl+Shift+V", action: () => _safeFlipLayer({ vertical: true }),   disabled: isAdjust },
        { type: "sep" },
        { label: _i18n("layerCtx.rotateCw", "Rotate 90° CW"),  action: () => _safeRotateLayer(Math.PI / 2),  disabled: isAdjust },
        { label: _i18n("layerCtx.rotateCcw", "Rotate 90° CCW"), action: () => _safeRotateLayer(-Math.PI / 2), disabled: isAdjust },
        { label: _i18n("layerCtx.rotate180", "Rotate 180°"),    action: () => _safeRotateLayer(Math.PI),      disabled: isAdjust },
        { label: _i18n("layerCtx.rotateArbitrary", "Rotate Arbitrary…"), action: () => {
            const ans = prompt("Rotate by how many degrees? (positive = clockwise)", "15");
            if (ans === null) return;
            const deg = parseFloat(ans);
            if (!Number.isFinite(deg)) { if (window.showToast) window.showToast("Invalid angle", "warning"); return; }
            _safeRotateLayer(deg * Math.PI / 180);
        }, disabled: isAdjust },
    ];

    menu.innerHTML = items.map(item => {
        if (item.type === "sep") return `<div style="height:1px;background:var(--border-subtle,#222);margin:3px 0;"></div>`;
        const dim = item.disabled ? "opacity:0.4;cursor:not-allowed;" : "cursor:pointer;";
        return `<div class="ctx-menu-item" style="padding:5px 12px;display:flex;justify-content:space-between;align-items:center;gap:16px;${dim}">
            <span>${item.label}</span>
            ${item.shortcut ? `<span style="color:var(--text-4,#666);font-size:10px;font-family:var(--mono,monospace);">${item.shortcut}</span>` : ""}
        </div>`;
    }).join("");

    const menuItems = menu.querySelectorAll(".ctx-menu-item");
    let actionIdx = 0;
    for (const item of items) {
        if (item.type === "sep") continue;
        const el = menuItems[actionIdx++];
        if (!el) continue;
        if (item.disabled) continue;
        el.addEventListener("click", () => { _hideCtxMenu(); item.action(); });
        el.addEventListener("mouseenter", () => el.style.background = "var(--accent-dim, #333)");
        el.addEventListener("mouseleave", () => el.style.background = "transparent");
    }

    menu.style.left = Math.min(x, window.innerWidth - 220) + "px";
    menu.style.top = Math.min(y, window.innerHeight - 240) + "px";
    menu.style.display = "block";
}

// NM1. Right-click › Open in New Tab: the picture as Save as PNG flattens it,
// shown in a browser tab and written nowhere. Everything happens inside the
// click, so the popup blocker treats the tab as the click's own; a blob URL
// (CSP img-src allows blob:) instead of a data URL, which Chrome refuses to
// open at the top level. The last few stay alive so a reload of the tab works.
const _openedCanvasUrls = [];
function _ctxOpenCanvasInNewTab() {
    const C = window.StudioCore;
    let url;
    try {
        const dataUrl = C.exportFlattened("image/png");
        const bytes = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
        const buffer = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
        url = URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
    } catch (e) {
        console.error("[StudioUI] Open in New Tab failed:", e);
        if (window.showToast) window.showToast("Could not open the picture in a new tab", "error");
        return;
    }
    _openedCanvasUrls.push(url);
    while (_openedCanvasUrls.length > 5) URL.revokeObjectURL(_openedCanvasUrls.shift());
    if (!window.open(url, "_blank") && window.showToast) {
        window.showToast("The browser blocked the new tab -- allow pop-ups for Studio", "info");
    }
}

async function _ctxSaveCanvas(fmt, applyWm) {
    const C = window.StudioCore;
    const mimeMap = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };
    let dataUrl = C.exportFlattened(mimeMap[fmt]);
    const State = window.State;

    // Export-time watermark: when a watermark is configured and the apply
    // mode is "export" (the default), exports are stamped unless the save
    // menu's checkbox was unticked (applyWm === false; undefined = auto).
    // The flattened PNG round-trips through the backend compositor — the
    // same apply_watermark the legacy generation-time mode uses — BEFORE
    // the save call embeds infotext, so the shipped file carries both.
    const wmConfigured = !!(State?.watermarkEnable && (State.watermarkName || "").trim()
        && (State.watermarkApplyMode || "export") === "export");
    if (wmConfigured && applyWm !== false) {
        try {
            const r = await fetch(`${window.API.base}/studio/export_watermark`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    image_b64: dataUrl,
                    name: State.watermarkName,
                    position: State.watermarkPosition || "bottom-right",
                    opacity: State.watermarkOpacity ?? 1.0,
                    scale: State.watermarkScale ?? 0.15,
                    margin: State.watermarkMargin ?? 16,
                    rotation: State.watermarkRotation ?? 0,
                }),
            });
            const data = await r.json();
            if (r.ok && data.ok && data.image_b64) {
                dataUrl = data.image_b64;
                // apply_watermark never raises: changed:false means the
                // configured mark couldn't be applied (file missing/renamed,
                // opacity 0). The export proceeds unstamped — say so rather
                // than let the user believe a mark they can't see is there.
                if (data.changed === false) {
                    const msg = window.I18N?.t?.("toast.export.watermarkNotApplied",
                        "Watermark not applied — check the watermark file in Settings")
                        || "Watermark not applied — check the watermark file in Settings";
                    if (window.showToast) window.showToast(msg, "info");
                }
            } else throw new Error(data.error || `HTTP ${r.status}`);
        } catch (e) {
            console.error("[StudioUI] Export watermark failed:", e);
            const msg = window.I18N?.t?.("toast.export.watermarkFailed", "Watermark failed — exporting unstamped")
                || "Watermark failed — exporting unstamped";
            if (window.showToast) window.showToast(msg, "error");
        }
    }

    // Embed generation metadata when available (all formats that support it)
    let metadata = null;
    if (State?.embedMetadata && State.sessionEntries?.length) {
        metadata = State.sessionEntries[State.selectedOutputIdx]?.infotext
            || State.sessionEntries[0]?.infotext || null;
    }

    // Use the active Canvas document's name as the save filename hint so
    // the file lands on disk with a recognizable name (and the URL the
    // saved image opens at carries that name into the browser's
    // right-click "Save image as…" suggestion). Without this hint the
    // backend falls back to studio_<timestamp>_<pid>, and some browsers
    // suggest "Untitled" when opening the resulting /file= URL.
    const docName = (window.StudioDocs?.activeDoc?.name || "").trim() || null;

    try {
        const result = await window.API.saveImage({
            image_b64: dataUrl,
            format: fmt,
            // Quality by the requested fmt (not the active generation format)
            quality: window.StudioOutputSettings?.qualityForFormat?.(fmt)
                ?? window.StudioOutputSettings?.defaults?.jpeg ?? 80,
            metadata: metadata,
            filename: docName,
        });
        if (result.ok) {
            // Open what was saved -- the browser shows it with native Save
            // Image As on right-click. P3: Standalone answers with an opaque
            // `url` (no filesystem path crosses the wire); the Extension
            // answered with `path` for its `/file=` route. A save into a
            // folder outside Studio's results has neither, and is still a
            // save: requiring `path` here turned every Standalone export into
            // "Saved locally (server unavailable)" plus a second download.
            const openUrl = result.url ? `${window.API.base}${result.url}`
                : (result.path ? `${window.API.base}/file=${result.path}` : null);
            if (openUrl) window.open(openUrl, "_blank");
            if (window.showToast) window.showToast(`Saved ${fmt.toUpperCase()} → ${result.filename}`, "success");
        } else {
            throw new Error(result.error || "Save failed");
        }
    } catch (e) {
        console.error("[StudioUI] Save failed:", e);
        // Fallback: client-side download. dataUrl is always PNG now, so the
        // file extension must match regardless of the user's chosen format.
        const a = document.createElement("a");
        a.href = dataUrl;
        // NM2. The document's name, as the server save would have used.
        a.download = (docName ? docName.replace(/[\\/:*?"<>|]/g, "_") : `studio_${Date.now()}`) + ".png";
        document.body.appendChild(a); a.click();
        setTimeout(() => document.body.removeChild(a), 100);
        if (window.showToast) window.showToast(`Saved locally (server unavailable)`, "info");
    }
}

// ── Keyboard Shortcuts ──────────────────────────────────

// Transform-mode toggles take precedence over these tool actions while a
// transform is active (see the guard in bindKeys) — V flips vertically,
// W toggles warp, K skew, P perspective, exactly as before the registry.
const _TRANSFORM_PRIORITY_ACTIONS = new Set([
    "canvas.tool.transform", "canvas.tool.wand",
    "canvas.tool.clone", "canvas.tool.pixelate",
]);

// Execute a registry-matched canvas action. Bodies are the former
// hardcoded tool-switch cases, keyed by action ID instead of e.key so
// custom bindings work on any keyboard layout (see shortcuts.js).
// Returns true when the action was handled.
function _dispatchCanvasShortcut(actionId, e) {
    switch (actionId) {
        case "canvas.tool.brush": setTool("brush"); return true;
        case "canvas.tool.eraser": setTool("eraser"); return true;
        case "canvas.tool.eyedropper": setTool("eyedropper"); return true;
        case "canvas.tool.fillGradient": setTool(S.tool === "fill" ? "gradient" : "fill"); return true;
        case "canvas.tool.smudge": setTool("smudge"); return true;
        case "canvas.tool.blur": setTool("blur"); return true;
        case "canvas.tool.marquee": setTool("select"); return true;
        case "canvas.tool.lasso": {
            // The real event's shiftKey keeps existing Shift+L behavior.
            const lassoOrder = ["lasso", "polylasso", "maglasso"];
            const cur = lassoOrder.indexOf(S.tool);
            setTool(e.shiftKey ? lassoOrder[(cur + 1) % 3] : (cur >= 0 ? lassoOrder[(cur + 1) % 3] : "lasso"));
            return true;
        }
        case "canvas.tool.ellipse": setTool("ellipse"); return true;
        case "canvas.tool.wand": setTool("wand"); return true;
        case "canvas.tool.transform": setTool("transform"); return true;
        case "canvas.mask.toggle": toggleMaskMode(); return true;
        case "canvas.tool.crop": setTool("crop"); return true;
        case "canvas.tool.text": setTool("text"); return true;
        case "canvas.tool.shape": setTool("shape"); return true;
        case "canvas.colors.reset": {
            // Reset fg/bg to black/white (industry standard)
            S.color = "#000000"; S.bgColor = "#ffffff";
            _updateHSVFromColor(S.color); _applyHSV();
            _drawHueWheel(); _drawSVSquare();
            return true;
        }
        case "canvas.tool.clone": setTool("clone"); return true;
        case "canvas.tool.pixelate": setTool("pixelate"); return true;
        case "canvas.tool.dodge": setTool("dodge"); return true;
        case "canvas.tool.liquify": setTool("liquify"); return true;
        case "canvas.colors.swap": {
            const tmp = S.color; S.color = S.bgColor; S.bgColor = tmp;
            updateColorUI(); return true;
        }
        case "canvas.brushSize.decrease": S.brushSize = Math.max(1, S.brushSize - 1); _syncCtxBar(); _redraw(); return true;
        // A key called "increase" must never make the brush smaller.
        //
        // This was `Math.min(100, ...)` while the Size control offers up to
        // 500, so a brush set to 300 with the scrub jumped DOWN to 100 on the
        // first press -- measured live: brushPx 3991 -> 768. Two parts of one
        // codebase disagreeing about the maximum, which is the same shape as
        // the role-set and smoothing defects.
        //
        // The bound is read from the control itself rather than restated here,
        // so the two cannot drift apart again; `Math.max` then guarantees the
        // direction whatever the control says.
        case "canvas.brushSize.increase": {
            const sizeControl = document.querySelector('[data-key="size"]');
            const ceiling = Number(sizeControl && sizeControl.dataset.max) || 500;
            S.brushSize = Math.max(S.brushSize, Math.min(ceiling, S.brushSize + 1));
            _syncCtxBar(); _redraw(); return true;
        }
        case "canvas.brushHardness.decrease": S.brushHardness = Math.max(0, (S.brushHardness ?? 1) - 0.1); _syncCtxBar(); _redraw(); return true;
        case "canvas.brushHardness.increase": S.brushHardness = Math.min(1, (S.brushHardness ?? 1) + 0.1); _syncCtxBar(); _redraw(); return true;
        case "canvas.zoom.fit": C.zoomFit(); updateStatus(); _redraw(); return true;
    }
    return false;
}

function bindKeys() {
    document.addEventListener("keydown", e => {
        // Canvas keyboard is inactive while another main page (e.g. Settings) is open
        if (!document.getElementById("app-studio")?.classList.contains("active")) return;
        if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || e.target.isContentEditable) return;

        // Let focused native controls keep Enter/Space activation.
        if ((e.key === " " || e.key === "Enter") && e.target.closest?.("#toolstrip button, #contextBar button")) return;

        // Space for pan mode
        if (e.key === " " && !e.repeat) {
            e.preventDefault();
            _spaceDown = true;
            if (S.canvas) S.canvas.style.cursor = "grab";
            return;
        }

        // Registry-resolved canvas shortcuts (customizable). Matched
        // BEFORE the Ctrl-combo block so bindings to AltGr-produced
        // characters (reported as Ctrl+Alt on many layouts) can still
        // fire; the built-in defaults all prohibit Ctrl/Meta, so the
        // stateful Ctrl combos below are unaffected. While a transform
        // is active, the actions whose default keys double as transform
        // toggles (V/W/K/P) skip the registry so the transform block
        // keeps its current precedence.
        const _sc = window.Shortcuts ? window.Shortcuts.match(e, { scope: "canvas" }) : null;
        if (_sc && !(S.transform.active && _TRANSFORM_PRIORITY_ACTIONS.has(_sc.actionId))) {
            if (_dispatchCanvasShortcut(_sc.actionId, e)) {
                e.preventDefault();
                return;
            }
        }

        // Ctrl combos
        if (e.ctrlKey || e.metaKey) {
            // Ctrl+Shift+V → Flip active layer vertically. Has to come
            // before the Ctrl+V (paste) case below, which returns
            // unconditionally regardless of shift. Routes through the
            // safe helper so a Transform-in-progress toggles the
            // floating preview's flip flag instead of mutating the
            // (already partially cleared) source layer canvas.
            if (e.shiftKey && e.key.toLowerCase() === "v") {
                e.preventDefault();
                _safeFlipLayer({ vertical: true });
                return;
            }
            switch (e.key.toLowerCase()) {
                case "z": {
                    e.preventDefault();
                    // Develop module owns its own undo stack of developParams
                    // snapshots. When the Develop panel is visible AND has
                    // something to (un)do, consume the keystroke there and
                    // skip the canvas/layer undo. Falls through otherwise.
                    var D = window.StudioDevelop;
                    if (D && D.isPanelVisible && D.isPanelVisible()) {
                        var handled = e.shiftKey
                            ? (D.canRedo && D.canRedo() && D.redo && D.redo())
                            : (D.canUndo && D.canUndo() && D.undo && D.undo());
                        if (handled) return;
                    }
                    e.shiftKey ? C.redo() : C.undo();
                    renderLayerPanel(); renderHistoryPanel(); _redraw();
                    return;
                }
                case "a": e.preventDefault(); C.selectionStep("Select: All", () => C.selectionAll()); startMarchingAnts(); renderHistoryPanel(); _redraw(); return;
                case "d": e.preventDefault(); C.selectionStep("Select: Deselect", () => C.selectionClear()); stopMarchingAnts(); renderHistoryPanel(); _redraw(); return;
                case "c": if (S.selection.active) { e.preventDefault(); C.selectionCopy(); } return;
                case "x": if (S.selection.active) { e.preventDefault(); C.selectionCut(); _redraw(); } return;
                case "v": if (S.clipboard) { e.preventDefault(); C.selectionPaste(); renderLayerPanel(); _redraw(); } return;
                case "e":
                    e.preventDefault();
                    if (e.shiftKey) {
                        // Ctrl+Shift+E — Flatten visible
                        _flattenVisible();
                    } else {
                        // Ctrl+E — Merge down
                        _mergeDown();
                    }
                    return;
                case "j":
                    e.preventDefault();
                    // Ctrl+J — Duplicate layer
                    _duplicateLayer();
                    return;
                case "n":
                    if (e.shiftKey) {
                        e.preventDefault();
                        // Ctrl+Shift+N — New layer
                        _addLayer();
                    }
                    return;
                case "h":
                    if (e.shiftKey) {
                        e.preventDefault();
                        // Ctrl+Shift+H — Flip active layer horizontally.
                        // Routes through the safe helper so the floating
                        // Transform preview is updated instead of the
                        // source layer when a transform is in progress.
                        _safeFlipLayer({ horizontal: true });
                    }
                    return;
            }
            if (e.shiftKey && e.key.toLowerCase() === "i") { e.preventDefault(); C.selectionStep("Select: Invert", () => C.selectionInvert()); renderHistoryPanel(); _redraw(); return; }
            return;
        }

        // Delete/Backspace
        if (e.key === "Delete" || e.key === "Backspace") {
            if (S.transform.active) {
                // Delete the transformed content (don't commit it back)
                e.preventDefault();
                _resetTransformState();
                renderLayerPanel(); renderHistoryPanel(); _redraw(); return;
            }
            if (S.selection.active) { e.preventDefault(); C.saveUndo("Delete"); C.selectionDelete(); _redraw(); return; }
            // No selection, no transform — reset canvas (undoable)
            e.preventDefault();
            C.saveStructuralUndo("Clear canvas");
            S.layers.length = 0;
            const bg = C.makeLayer("Background", "paint");
            bg.ctx.fillStyle = "#ffffff";
            bg.ctx.fillRect(0, 0, S.W, S.H);
            S.layers.push(bg);
            S.activeLayerIdx = 0;
            C.composite();
            renderLayerPanel(); renderHistoryPanel(); _redraw();
            return;
        }

        // Transform commit/cancel/flip
        if (e.key === "Enter" && S.transform.active) { e.preventDefault(); _commitTransform(); _redraw(); return; }
        if (S.transform.active) {
            // H/V flip while transform active (not in perspective)
            if (e.key.toLowerCase() === "h" && !e.ctrlKey) {
                e.preventDefault();
                if (S.transform.perspective) return;
                S.transform.flipH = !S.transform.flipH;
                _redraw(); return;
            }
            if (e.key.toLowerCase() === "v" && !e.ctrlKey) {
                e.preventDefault();
                if (S.transform.perspective) return;
                S.transform.flipV = !S.transform.flipV;
                _redraw(); return;
            }
            // A: toggle aspect ratio lock (not in perspective)
            if (e.key.toLowerCase() === "a" && !e.ctrlKey) {
                e.preventDefault();
                if (S.transform.perspective) return;
                S.transform.aspectLock = !S.transform.aspectLock;
                if (window.showToast) showToast("Aspect lock " + (S.transform.aspectLock ? "ON" : "OFF"), "info");
                return;
            }
            // K: toggle skew mode
            if (e.key.toLowerCase() === "k" && !e.ctrlKey) {
                e.preventDefault();
                if (S.transform.perspective) return; // can't skew while in perspective
                S.transform.skewMode = !S.transform.skewMode;
                const btn = document.getElementById("tfSkewBtn");
                if (btn) btn.classList.toggle("active", S.transform.skewMode);
                if (window.showToast) showToast("Skew " + (S.transform.skewMode ? "ON" : "OFF"), "info");
                _redraw(); return;
            }
            // P: toggle perspective mode
            if (e.key.toLowerCase() === "p" && !e.ctrlKey) {
                e.preventDefault();
                _togglePerspective();
                return;
            }
            // W: toggle warp mode
            if (e.key.toLowerCase() === "w" && !e.ctrlKey) {
                e.preventDefault();
                _toggleWarp();
                return;
            }
        }
        if (e.key === "Escape") {
            if (S.drawing) { e.preventDefault(); C.abortStroke(); _redraw(); renderHistoryPanel(); return; }
            // CT4: Escape mid-drag gives the drag up; it used to fall through
            // to Deselect and lose the committed selection too.
            if (S.selection.dragging) { e.preventDefault(); _abandonSelectionDrag(); return; }
            if (S._polyPoints) { e.preventDefault(); S._polyPoints = null; C.cancelSelectionStep(); _redraw(); return; }
            if (S._magAnchors) { e.preventDefault(); _clearMagLasso(); C.cancelSelectionStep(); _redraw(); return; }
            if (S.transform.active) {
                e.preventDefault();
                const L = S.layers[S.transform.layerIdx];
                if (L && S.transform.originalData) {
                    L.ctx.putImageData(S.transform.originalData, 0, 0);
                    // Restoring originalData brings back the cleared
                    // bounds rect, but the composite cache was built
                    // from the cleared layer at transform-start. Bump
                    // the version so the next composite recomputes
                    // from the restored pixels.
                    C.markCompositeDirty();
                }
                // CT11: a cancelled transform leaves no step and keeps its
                // selection.
                const t = S.transform;
                if (t.undoEntry && S.undoStack[S.undoStack.length - 1] === t.undoEntry) {
                    S.undoStack.pop();
                    S.redoStack = t.redoBefore || [];
                }
                if (t.selectionBefore) { C.restoreSelection(t.selectionBefore); startMarchingAnts(); }
                _resetTransformState();
                renderHistoryPanel();
                _redraw(); return;
            }
            if (S.regionMode) { e.preventDefault(); S.regionMode = false; S.activeRegionId = null; renderRegionPanel(); _redraw(); return; }
            if (S.selection.active) { e.preventDefault(); C.selectionStep("Select: Deselect", () => C.selectionClear()); stopMarchingAnts(); renderHistoryPanel(); _redraw(); return; }
        }

        // Tool shortcuts are registry actions now — resolved above via
        // Shortcuts.match() so they stay remappable per keyboard layout.
    });

    document.addEventListener("keyup", e => {
        // Not page-guarded — clearing space state must always run (see the
        // bindCanvas keyup note); the keydown guard above is what isolates input.
        if (e.key === " ") {
            _spaceDown = false;
            if (S.canvas && !S.zoom.panning) setTool(S.tool); // restore cursor
        }
    });
}

// ========================================================================
// SCRUB LABELS — Photoshop-style drag-to-adjust / click-to-type
// ========================================================================
const _scrubMap = {
    size:      { get: () => S.brushSize,                    set: v => { S.brushSize = v; } },
    opacity:   { get: () => Math.round(S.brushOpacity*100), set: v => { S.brushOpacity = v/100; } },
    // No `flow` entry: the owner scrapped the control (V2 sign-off round 1).
    hardness:  { get: () => Math.round(S.brushHardness*100),set: v => { S.brushHardness = v/100; } },
    smoothing: { get: () => S.smoothing ?? 4,               set: v => { S.smoothing = v; } },
    strength:  { get: () => Math.round(S.toolStrength*100), set: v => { S.toolStrength = v/100; } },
    spacing:   { get: () => Math.round((S.liquifySpacing || 0.2)*100), set: v => { S.liquifySpacing = v/100; } },
    blur:      { get: () => parseInt(document.getElementById("paramMaskBlur")?.value)||0,
                 set: v => { const el=document.getElementById("paramMaskBlur"); if(el) el.value=v; } },
    padding:   { get: () => parseInt(document.getElementById("paramPadding")?.value)||0,
                 set: v => { const el=document.getElementById("paramPadding"); if(el) el.value=v; } },
    sampleRadius: { get: () => S.sampleRadius || 1, set: v => { S.sampleRadius = v; } },
    // CT12: Fill's per-channel tolerance; 32 is what it always used.
    fillTolerance: { get: () => S.fillTolerance ?? 32, set: v => { S.fillTolerance = v; } },
    // CT10 Paint Mixer: how much of the picked-up colour the brush lays.
    brushMix:  { get: () => Math.round((S.brushMix ?? 0.5) * 100), set: v => { S.brushMix = v / 100; } },
    symmetryAxes: { get: () => S.symmetryAxes || 4, set: v => { S.symmetryAxes = v; _redraw(); } },
    ratio:     { get: () => Math.round((S.brushRatio || 1.0) * 100), set: v => { S.brushRatio = v / 100; } },
    // SR2-2. A context-bar scrub now as well as the flyout slider, so it
    // refreshes the flyout rather than leave it showing a stale value.
    density:   { get: () => Math.round((S.brushDensity || 1.0) * 100), set: v => { S.brushDensity = v / 100; _syncDynamicsPanel(); } },
    spikes:    { get: () => S.brushSpikes || 2, set: v => { S.brushSpikes = v; } },
    angle:     { get: () => Math.round(S.brushAngle || 0), set: v => { S.brushAngle = v; } },
    taperIn:   { get: () => Math.round((S.brushTaperIn || 0) * 100), set: v => { S.brushTaperIn = v / 100; } },
};

function _scrubDisplay(el) {
    const key = el.dataset.key;
    const m = _scrubMap[key]; if (!m) return;
    // English label: data-label override > capitalized key. Then route
    // through I18N.t with ctxBar.scrub.<key> so the locale-aware text
    // shows. The colon-space-value-suffix trailing format stays
    // locale-neutral (numeric value + unit symbol).
    const englishLabel = el.dataset.label || (key.charAt(0).toUpperCase() + key.slice(1));
    const label = (window.I18N && window.I18N.t)
        ? window.I18N.t("ctxBar.scrub." + key, englishLabel)
        : englishLabel;
    const suffix = el.dataset.suffix || "";
    // Brush size gets its EFFECTIVE PIXEL WIDTH alongside the slider number.
    //
    // The slider is not pixels and never was: `brushPx()` runs the value
    // through a power curve against the document's short side, so on a 768px
    // document slider 40 is 194 px, slider 100 is 768 px -- the whole canvas --
    // and everything above 100 is larger than the image. Four fifths of the
    // control's travel therefore LOOKS inert, because the dab already covers
    // everything, while it is really still changing the falloff geometry.
    //
    // Showing the pixels makes the control truthful without removing any of
    // its range and without changing what a saved brush size means. The
    // alternative -- rescaling the curve, or capping the control at 100 --
    // would do one or both, and capping would take range away from a control,
    // which is the thing this product has a standing ruling against.
    //
    // Computed at render, not cached: it depends on the document's short side,
    // and the bar is re-synced when an action completes for exactly that
    // reason.
    //
    // BE2. In `document_pixels` mode the slider value IS the pixel width, so
    // the parenthetical would read "Size: 5 (5 px)" -- true, and noise. The
    // label says "5 px" instead, which is the same fact stated once.
    //
    // The parenthetical is not dropped because it is redundant in one mode; it
    // is kept in the other because there it carries information the number
    // does not.
    let trailing = "";
    if (key === "size" && C && typeof C.brushPx === "function") {
        try {
            trailing = (S.brushSizeMode === "document_pixels")
                ? " px"
                : " (" + C.brushPx() + " px)";
        } catch (_) { trailing = ""; }
    }
    // WS1. Built as name / value / unit spans so the bar reads as a quiet
    // label and a bright value ("Size 20 69 px") rather than one run of text.
    // The parentheses of the pixel width are only punctuation for the old
    // single-string form, so they are dropped here.
    const name = document.createElement("span");
    name.className = "ctx-k";
    name.textContent = label;
    const value = document.createElement("span");
    value.className = "ctx-v";
    value.textContent = m.get() + suffix;
    el.textContent = "";
    el.append(name, value);
    const unit = trailing.replace(/^\s*\(|\)\s*$/g, "").trim();
    if (unit) {
        const u = document.createElement("span");
        u.className = "ctx-u";
        u.textContent = unit;
        el.append(u);
    }
    el.setAttribute("aria-label", label + ": " + m.get() + suffix + trailing);
}

function _syncCtxBar() {
    document.querySelectorAll("#contextBar .ctx-scrub, #inpaintBar .ctx-scrub").forEach(_scrubDisplay);
    // BE13. The Pixel Perfect regime depends on the brush WIDTH, so the
    // report has to be refreshed wherever the width can have changed --
    // which is exactly what this function is already called for.
    try { _syncPixelButtons(); } catch (_) { /* never break painting */ }
}

// The Size label carries a pixel width derived from the DOCUMENT's short side,
// so it goes stale the moment the document is resized or a differently sized
// one is opened -- and a stale number on a label that exists to be accurate is
// worse than no number at all.
//
// Watched rather than notified, because there is nothing to subscribe to:
// `resizeCanvas` bumps no revision and fires no action-complete, so the eight
// call sites that resize a document announce nothing. Patching all eight would
// be the same "one more spelling of the same rule" that this codebase keeps
// paying for, and the ninth would be added without it.
//
// So the check lives where a resize is always followed by a repaint. It is one
// integer comparison per frame; the DOM is only touched when the size actually
// changed.
let _ctxBarShortSide = 0;
function _refreshCtxBarIfDocumentResized() {
    const shortSide = Math.min(S.W || 0, S.H || 0);
    if (shortSide === _ctxBarShortSide) return;
    _ctxBarShortSide = shortSide;
    try { _syncCtxBar(); } catch (_) { /* never break painting */ }
}

// Re-render scrub labels and the layer panel on locale switch.
// applyToDom() handles markup data-i18n* attributes, but the scrub
// textContent (computed from data-key) and layer-panel blend-mode
// labels (looked up at render time) need to be re-rendered manually.
window.addEventListener("i18n:change", () => {
    _syncCtxBar();
    if (typeof renderLayerPanel === "function") renderLayerPanel();
});

// BE13. The two method toggles, and the honest report on the second.
//
// `pixelPerfectActive` is not the same question as "is the toggle on". A
// corner filter on a 40px brush is meaningless -- its cells are dab centres of
// a wide tip -- so the engine restricts it to the regime it supports, and the
// button SAYS SO rather than sitting lit while doing nothing. A control that
// silently does nothing is the defect BE1's whole guard set exists to catch,
// and it would be a poor package that reintroduced it while fixing another.
function _syncPixelButtons() {
    document.getElementById("brushMixBtn")?.classList.toggle("active", !!S.brushMixOn);   // CT10
    const alias = document.getElementById("aliasedBtn");
    if (alias) alias.classList.toggle("active", !!S.brushAliased);
    const pp = document.getElementById("pixelPerfectBtn");
    if (!pp) return;
    pp.classList.toggle("active", !!S.brushPixelPerfect);
    const live = C.pixelPerfectActive && C.pixelPerfectActive();
    // Dimmed inline rather than by a class, so this package does not have to
    // repin app.css for a two-state hint.
    pp.style.opacity = (S.brushPixelPerfect && !live) ? "0.45" : "";
    pp.title = !S.brushPixelPerfect
        ? "Pixel Perfect: one-pixel corners (needs Aliased and a 1px brush)"
        : (live
            ? "Pixel Perfect: on"
            : "Pixel Perfect is on but not in effect \u2014 it needs Aliased and a brush "
              + (C.PP_MAX_WIDTH || 1.5) + "px or narrower");
}

function _syncDynamicsPanel() {
    const d = S.brushDynamics;
    const _set = (id, val, fmt) => { const el = document.getElementById(id); if (el) el.value = val; const v = document.getElementById(id + "Val"); if (v) v.textContent = fmt; };
    _set("dynSpacing", Math.round(d.spacing * 100), d.spacing.toFixed(2));
    _set("dynSizeJitter", Math.round(d.sizeJitter * 100), Math.round(d.sizeJitter * 100) + "%");
    _set("dynOpacityJitter", Math.round(d.opacityJitter * 100), Math.round(d.opacityJitter * 100) + "%");
    _set("dynScatter", Math.round(d.scatter * 100), Math.round(d.scatter * 100) + "%");
    _set("dynRotJitter", Math.round(d.rotationJitter * 100), Math.round(d.rotationJitter * 100) + "%");
    const fs = document.getElementById("dynFollowStroke"); if (fs) fs.checked = d.followStroke;
    const buildupBox = document.getElementById("dynBuildup");
    if (buildupBox) buildupBox.checked = !!S.brushBuildup;
    _set("dynRatio", Math.round((S.brushRatio || 1) * 100), Math.round((S.brushRatio || 1) * 100) + "%");
    _set("dynDensity", Math.round((S.brushDensity || 1) * 100), Math.round((S.brushDensity || 1) * 100) + "%");
    _set("dynSpikes", S.brushSpikes || 2, S.brushSpikes || 2);
    _set("dynAngle", Math.round(S.brushAngle || 0), Math.round(S.brushAngle || 0) + "\u00b0");
    _set("dynTaperIn", Math.round((S.brushTaperIn || 0) * 100), Math.round((S.brushTaperIn || 0) * 100) + "%");
    document.querySelectorAll("[data-falloff]").forEach(b => b.classList.toggle("active", b.dataset.falloff === (S.brushFalloff || "default")));
    // BE10. Read from S rather than left at the markup default, because the
    // paper belongs to the DOCUMENT: switching tabs must show the new
    // document's surface, not the last one's.
    const P = S.paper || { texture: "none", scale: 1, depth: 0 };
    const tex = document.getElementById("paperTexture");
    if (tex) tex.value = P.texture || "none";
    _set("paperDepth", Math.round((P.depth || 0) * 100), Math.round((P.depth || 0) * 100) + "%");
    _set("paperScale", Math.round((P.scale || 1) * 100), Math.round((P.scale || 1) * 100) + "%");
    _set("paperTooth", Math.round((S.brushGrain || 0) * 100), Math.round((S.brushGrain || 0) * 100) + "%");
}

function _initScrubLabels() {
    document.querySelectorAll("#contextBar .ctx-scrub, #inpaintBar .ctx-scrub").forEach(el => {
        const key = el.dataset.key;
        const m = _scrubMap[key]; if (!m) return;
        const min = +(el.dataset.min || 0);
        const max = +(el.dataset.max || 100);
        const step = +(el.dataset.step || 1);
        const suffix = el.dataset.suffix || "";
        // Resolve label through I18N each time so drag/edit keep the locale
        // version. Pre-resolving once captures whatever was active at handler
        // setup, which is fine for initial render but reverts to English the
        // moment we re-write textContent during drag/edit.
        const getLabel = () => {
            const eng = el.dataset.label || (key.charAt(0).toUpperCase() + key.slice(1));
            return (window.I18N && window.I18N.t) ? window.I18N.t("ctxBar.scrub." + key, eng) : eng;
        };

        let dragStartX = 0, dragStartVal = 0, dragged = false;

        el.addEventListener("pointerdown", e => {
            if (e.target.tagName === "INPUT" || e.target.isContentEditable) return; // don't interfere with text input
            e.preventDefault();
            dragStartX = e.clientX;
            dragStartVal = m.get();
            dragged = false;
            el.classList.add("scrubbing");
            _capture(el, e.pointerId);
        });

        el.addEventListener("pointermove", e => {
            if (!el.classList.contains("scrubbing")) return;
            const dx = e.clientX - dragStartX;
            if (Math.abs(dx) < 3 && !dragged) return; // dead zone
            dragged = true;
            // Sensitivity: 1px = 1 step for most, 0.5 step for fine controls
            const sensitivity = max <= 20 ? 0.3 : (max <= 100 ? 0.5 : 1);
            let v = dragStartVal + Math.round(dx * sensitivity / step) * step;
            v = Math.max(min, Math.min(max, v));
            m.set(v);
            el.textContent = getLabel() + ": " + v + suffix;
        });

        el.addEventListener("pointerup", e => {
            if (!el.classList.contains("scrubbing")) return;
            el.classList.remove("scrubbing");
            el.releasePointerCapture(e.pointerId);

            if (!dragged) {
                // Click — enter text editing mode
                const current = m.get();
                el.textContent = getLabel() + ": ";
                const input = document.createElement("input");
                input.type = "text";
                input.value = current;
                input.style.width = (String(current).length + 1) + "ch";
                el.appendChild(input);
                input.focus();
                input.select();

                const commit = () => {
                    let v = parseFloat(input.value);
                    if (isNaN(v)) v = current; // revert on bad input
                    v = Math.max(min, Math.min(max, Math.round(v / step) * step));
                    m.set(v);
                    _scrubDisplay(el);
                };
                input.addEventListener("blur", commit);
                input.addEventListener("keydown", ev => {
                    if (ev.key === "Enter") { commit(); input.blur(); }
                    if (ev.key === "Escape") { _scrubDisplay(el); }
                    ev.stopPropagation(); // don't trigger canvas shortcuts
                });
            }
        });
    });
}

// ========================================================================
// CONTEXT BAR DRAG
// ========================================================================
function _initCtxBarDrag() {
    const wrap = document.getElementById("ctxBarWrap");
    const handle = document.getElementById("ctxDragHandle");
    if (!wrap || !handle) return;

    // Restore saved position
    try {
        const saved = JSON.parse(localStorage.getItem("studioCtxBarPos"));
        if (saved && typeof saved.x === "number" && typeof saved.y === "number") {
            wrap.style.right = "auto";
            wrap.style.top = saved.y + "px";
            wrap.style.left = saved.x + "px";
            // Defer clamp to next frame so layout is settled
            requestAnimationFrame(() => {
                const parentRect = wrap.offsetParent?.getBoundingClientRect() || { width: window.innerWidth, height: window.innerHeight };
                const wrapRect = wrap.getBoundingClientRect();
                let x = saved.x, y = saved.y;
                const maxX = parentRect.width - wrapRect.width;
                const maxY = parentRect.height - wrapRect.height;
                if (x > maxX) { x = Math.max(0, maxX); wrap.style.left = x + "px"; }
                if (y > maxY) { y = Math.max(0, maxY); wrap.style.top = y + "px"; }
            });
        }
    } catch(e) {}

    let dragStartX, dragStartY, barStartX, barStartY;

    handle.addEventListener("pointerdown", e => {
        e.preventDefault();
        e.stopPropagation();
        const rect = wrap.getBoundingClientRect();
        const parent = wrap.offsetParent?.getBoundingClientRect() || { left: 0, top: 0 };
        barStartX = rect.left - parent.left;
        barStartY = rect.top - parent.top;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        wrap.classList.add("dragging");
        _capture(handle, e.pointerId);

        const onMove = ev => {
            const dx = ev.clientX - dragStartX;
            const dy = ev.clientY - dragStartY;
            const parentRect = wrap.offsetParent?.getBoundingClientRect() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
            const wrapRect = wrap.getBoundingClientRect();

            let nx = barStartX + dx;
            let ny = barStartY + dy;
            nx = Math.max(0, Math.min(nx, parentRect.width - wrapRect.width));
            ny = Math.max(0, Math.min(ny, parentRect.height - wrapRect.height));

            wrap.style.right = "auto";
            wrap.style.left = nx + "px";
            wrap.style.top = ny + "px";
        };

        const onUp = ev => {
            wrap.classList.remove("dragging");
            handle.releasePointerCapture(ev.pointerId);
            handle.removeEventListener("pointermove", onMove);
            handle.removeEventListener("pointerup", onUp);

            try {
                localStorage.setItem("studioCtxBarPos", JSON.stringify({
                    x: parseFloat(wrap.style.left),
                    y: parseFloat(wrap.style.top)
                }));
            } catch(e) {}
        };

        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
    });

    // Double-click handle resets to default position
    handle.addEventListener("dblclick", e => {
        e.preventDefault();
        wrap.style.right = "";
        wrap.style.left = "";
        wrap.style.top = "";
        try { localStorage.removeItem("studioCtxBarPos"); } catch(e) {}
    });

    // Clamp to viewport on resize (fixes bar hiding behind panel when leaving fullscreen)
    function _clampCtxBar() {
        if (!wrap.style.left || wrap.style.left === "") return; // default position, CSS handles it
        const parentRect = wrap.offsetParent?.getBoundingClientRect() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
        const wrapRect = wrap.getBoundingClientRect();
        let x = parseFloat(wrap.style.left);
        let y = parseFloat(wrap.style.top);
        const maxX = parentRect.width - wrapRect.width;
        const maxY = parentRect.height - wrapRect.height;
        let clamped = false;
        if (x > maxX) { x = Math.max(0, maxX); clamped = true; }
        if (y > maxY) { y = Math.max(0, maxY); clamped = true; }
        if (clamped) {
            wrap.style.left = x + "px";
            wrap.style.top = y + "px";
            try { localStorage.setItem("studioCtxBarPos", JSON.stringify({ x, y })); } catch(e) {}
        }
    }
    window.addEventListener("resize", _clampCtxBar);
}

// ========================================================================
// TOOLBAR BINDINGS
// ========================================================================
function bindToolbar() {
    // Tool buttons
    document.querySelectorAll("#toolstrip [data-tool]").forEach(btn => {
        btn.addEventListener("click", () => setTool(btn.dataset.tool));
    });

    // Context bar scrub labels
    _initScrubLabels();

    // Context bar drag
    _initCtxBarDrag();

    // CT3. The named-preset picker, populated from the ONE contract.
    {
        const picker = document.getElementById("brushPresetPicker");
        const list = (window.StudioCore && window.StudioCore.DEFAULT_BRUSH_PRESETS) || [];
        if (picker && list.length) {
            for (const entry of list) {
                const option = document.createElement("option");
                option.value = entry.name;
                option.textContent = entry.name;   // textContent: a name is data
                picker.appendChild(option);
            }
            picker.addEventListener("change", () => {
                const chosen = picker.value;
                if (!chosen) return;
                if (!C.applyBrushPreset(chosen)) return;
                // Everything the preset touched, shown. A picker that changed
                // the stroke without moving the controls would be the same
                // class of lie this package is removing, pointing the other
                // way.
                _syncCtxBar();
                _syncDynamicsPanel();
                document.querySelectorAll("#brushPresets .brush-preset-btn:not(#dynamicsToggle)")
                    .forEach((b, i) => b.classList.toggle(
                        "active", presetNames[i] === S.brushPreset));
                _redraw();
            });
        }
    }

    // Brush presets
    const presetNames = ["round", "flat", "scatter", "marker", "custom"];
    // The query counts EVERY button, disabled ones included, because `i`
    // indexes `presetNames` positionally -- filtering the disabled Custom
    // button out here would shift every preset after it onto the wrong name.
    //
    // Nothing else is needed to stop it being selected: a disabled <button>
    // dispatches no click event, so this listener is never reached on it.
    // Said explicitly because "it is disabled in the markup" is the kind of
    // claim that deserves to be checked rather than assumed.
    document.querySelectorAll("#brushPresets .brush-preset-btn:not(#dynamicsToggle)").forEach((btn, i) => {
        btn.addEventListener("click", () => {
            S.brushPreset = presetNames[i] || "round";
            document.querySelectorAll("#brushPresets .brush-preset-btn:not(#dynamicsToggle)").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
        });
    });

    // Dynamics panel toggle
    document.getElementById("dynamicsToggle")?.addEventListener("click", () => {
        const dp = document.getElementById("dynamicsPanel");
        if (dp) {
            dp.style.display = dp.style.display === "none" ? "" : "none";
            if (dp.style.display !== "none") _syncDynamicsPanel();
        }
    });

    // Dynamics sliders
    document.getElementById("dynSpacing")?.addEventListener("input", e => {
        S.brushDynamics.spacing = +e.target.value / 100;
        const v = document.getElementById("dynSpacingVal"); if (v) v.textContent = S.brushDynamics.spacing.toFixed(2);
    });
    document.getElementById("dynSizeJitter")?.addEventListener("input", e => {
        S.brushDynamics.sizeJitter = +e.target.value / 100;
        const v = document.getElementById("dynSizeJitterVal"); if (v) v.textContent = Math.round(+e.target.value) + "%";
    });
    document.getElementById("dynOpacityJitter")?.addEventListener("input", e => {
        S.brushDynamics.opacityJitter = +e.target.value / 100;
        const v = document.getElementById("dynOpacityJitterVal"); if (v) v.textContent = Math.round(+e.target.value) + "%";
    });
    document.getElementById("dynScatter")?.addEventListener("input", e => {
        S.brushDynamics.scatter = +e.target.value / 100;
        const v = document.getElementById("dynScatterVal"); if (v) v.textContent = Math.round(+e.target.value) + "%";
    });
    document.getElementById("dynRotJitter")?.addEventListener("input", e => {
        S.brushDynamics.rotationJitter = +e.target.value / 100;
        const v = document.getElementById("dynRotJitterVal"); if (v) v.textContent = Math.round(+e.target.value) + "%";
    });
    document.getElementById("dynFollowStroke")?.addEventListener("change", e => {
        S.brushDynamics.followStroke = e.target.checked;
    });
    // CT3. Buildup. Written straight onto `S` rather than into
    // `brushDynamics`, because it is a PAINT setting beside Opacity and Flow,
    // not a jitter -- and the per-tool memory saves it as one.
    document.getElementById("dynBuildup")?.addEventListener("change", e => {
        S.brushBuildup = e.target.checked;
    });

    // Brush shape sliders (in dynamics panel)
    document.getElementById("dynRatio")?.addEventListener("input", e => {
        S.brushRatio = +e.target.value / 100;
        const v = document.getElementById("dynRatioVal"); if (v) v.textContent = Math.round(+e.target.value) + "%";
    });
    document.getElementById("dynDensity")?.addEventListener("input", e => {
        S.brushDensity = +e.target.value / 100;
        const v = document.getElementById("dynDensityVal"); if (v) v.textContent = Math.round(+e.target.value) + "%";
        // SR2-2. And the context bar's Density scrub.
        _syncCtxBar();
    });
    document.getElementById("dynAngle")?.addEventListener("input", e => {
        S.brushAngle = +e.target.value;
        const v = document.getElementById("dynAngleVal");
        if (v) v.textContent = Math.round(+e.target.value) + "\u00b0";
        _redraw();
    });
    document.getElementById("dynTaperIn")?.addEventListener("input", e => {
        S.brushTaperIn = +e.target.value / 100;
        const v = document.getElementById("dynTaperInVal");
        if (v) v.textContent = Math.round(+e.target.value) + "%";
    });
    document.getElementById("aliasedBtn")?.addEventListener("click", () => {
        S.brushAliased = !S.brushAliased;
        _syncPixelButtons();
    });
    // CT10 Paint Mixer: the Brush's Mix toggle.
    document.getElementById("brushMixBtn")?.addEventListener("click", () => {
        S.brushMixOn = !S.brushMixOn;
        _syncPixelButtons();
    });
    document.getElementById("pixelPerfectBtn")?.addEventListener("click", () => {
        S.brushPixelPerfect = !S.brushPixelPerfect;
        _syncPixelButtons();
    });

    document.getElementById("dynSpikes")?.addEventListener("input", e => {
        S.brushSpikes = +e.target.value;
        const v = document.getElementById("dynSpikesVal"); if (v) v.textContent = +e.target.value;
    });

    // BE10. Paper.
    //
    // `_paperChanged` and not a plain assignment: paper is a DOCUMENT
    // property, so a change has to reach the document snapshot or an F5 loses
    // it. `_saveDoc` is what recovery captures, and it only runs when
    // something asks it to.
    //
    // No `_redraw()` on these. Paper is applied when coverage becomes pixels,
    // so it changes the NEXT stroke and leaves every committed one alone --
    // which is the acceptance criterion "existing committed strokes remain
    // pixels and do not retroactively mutate". A redraw here would suggest
    // otherwise and do nothing.
    const _paperChanged = () => {
        if (window.StudioDocs && typeof window.StudioDocs.saveActiveDoc === "function") {
            window.StudioDocs.saveActiveDoc();
        }
    };
    document.getElementById("paperTexture")?.addEventListener("change", e => {
        S.paper = Object.assign({}, S.paper, { texture: e.target.value });
        _paperChanged();
    });
    document.getElementById("paperDepth")?.addEventListener("input", e => {
        S.paper = Object.assign({}, S.paper, { depth: +e.target.value / 100 });
        const v = document.getElementById("paperDepthVal");
        if (v) v.textContent = Math.round(+e.target.value) + "%";
        _paperChanged();
    });
    document.getElementById("paperScale")?.addEventListener("input", e => {
        S.paper = Object.assign({}, S.paper, { scale: +e.target.value / 100 });
        const v = document.getElementById("paperScaleVal");
        if (v) v.textContent = Math.round(+e.target.value) + "%";
        _paperChanged();
    });
    // Tooth is the BRUSH's, so it does not touch the document.
    document.getElementById("paperTooth")?.addEventListener("input", e => {
        S.brushGrain = +e.target.value / 100;
        const v = document.getElementById("paperToothVal");
        if (v) v.textContent = Math.round(+e.target.value) + "%";
    });

    // Shape mode buttons
    document.querySelectorAll("[data-smode]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-smode]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            S._shapeMode = btn.dataset.smode;
        });
    });
    document.querySelector("[data-sfill]")?.addEventListener("click", e => {
        S._shapeFilled = !S._shapeFilled;
        e.currentTarget.classList.toggle("active", S._shapeFilled);
    });

    // Gradient mode buttons
    document.querySelectorAll("[data-gmode]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-gmode]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            S._gradientMode = btn.dataset.gmode;
        });
    });

    // Dodge/Burn mode buttons
    document.querySelectorAll("[data-dbmode]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-dbmode]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            S._dodgeMode = btn.dataset.dbmode;
        });
    });

    // CT10: Blur/Sharpen and Clone/Heal sub-modes, as Dodge/Burn
    for (const [attr, key] of [["data-blurmode", "_blurMode"], ["data-clonemode", "_cloneMode"]]) {
        document.querySelectorAll("[" + attr + "]").forEach(btn => {
            btn.addEventListener("click", () => {
                document.querySelectorAll("[" + attr + "]").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                S[key] = btn.getAttribute(attr);
            });
        });
    }

    // Liquify sub-mode buttons
    document.querySelectorAll("[data-liqmode]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-liqmode]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            S.liquifyMode = btn.dataset.liqmode;
        });
    });

    // Transform skew mode toggle
    document.getElementById("tfSkewBtn")?.addEventListener("click", () => {
        if (!S.transform.active) {
            if (window.showToast) showToast("Click the canvas to start a transform first", "info");
            return;
        }
        if (S.transform.perspective || S.transform.warp) {
            if (window.showToast) showToast("Disable Perspective/Warp before enabling Skew", "info");
            return;
        }
        S.transform.skewMode = !S.transform.skewMode;
        document.getElementById("tfSkewBtn")?.classList.toggle("active", S.transform.skewMode);
        if (window.showToast) showToast("Skew " + (S.transform.skewMode ? "ON" : "OFF"), "info");
        _redraw();
    });

    // Perspective mode toggle
    document.getElementById("tfPerspBtn")?.addEventListener("click", () => {
        if (!S.transform.active) {
            if (window.showToast) showToast("Click the canvas to start a transform first", "info");
            return;
        }
        _togglePerspective();
    });

    // Warp mode toggle
    document.getElementById("tfWarpBtn")?.addEventListener("click", () => {
        if (!S.transform.active) {
            if (window.showToast) showToast("Click the canvas to start a transform first", "info");
            return;
        }
        _toggleWarp();
    });

    // Flip / rotate the active layer. All entry points (option bar,
    // layer-row context menu, keyboard) funnel through _safeFlipLayer
    // and _safeRotateLayer so a Transform-in-progress doesn't get its
    // floating preview desynced from the underlying layer canvas.
    document.getElementById("tfFlipHBtn")?.addEventListener("click", () => _safeFlipLayer({ horizontal: true }));
    document.getElementById("tfFlipVBtn")?.addEventListener("click", () => _safeFlipLayer({ vertical: true }));
    document.getElementById("tfRot90CWBtn")?.addEventListener("click", () => _safeRotateLayer(Math.PI / 2));
    document.getElementById("tfRot90CCWBtn")?.addEventListener("click", () => _safeRotateLayer(-Math.PI / 2));
    document.getElementById("tfRot180Btn")?.addEventListener("click", () => _safeRotateLayer(Math.PI));
    document.getElementById("tfRotArbBtn")?.addEventListener("click", () => {
        const ans = prompt("Rotate by how many degrees? (positive = clockwise)", "15");
        if (ans === null) return;
        const deg = parseFloat(ans);
        if (!Number.isFinite(deg)) {
            if (window.showToast) showToast("Invalid angle", "warning");
            return;
        }
        _safeRotateLayer(deg * Math.PI / 180);
    });

    // Warp density buttons (3/4/5)
    document.querySelectorAll("[data-wdensity]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-wdensity]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            S.transform.warpDensity = parseInt(btn.dataset.wdensity);
            _rebuildWarpGrid();
        });
    });

    // Warp MLS mode buttons (affine/similitude/rigid)
    document.querySelectorAll("[data-wmode]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-wmode]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            S.transform.warpMode = btn.dataset.wmode;
            _redraw();
        });
    });

    // Lasso subtool buttons (free/poly/magnetic)
    document.querySelectorAll("[data-lassotype]").forEach(btn => {
        btn.addEventListener("click", () => {
            setTool(btn.dataset.lassotype);
        });
    });

    // Transform numeric inputs — typed values update transform state
    const _tfApply = () => {
        if (!S.transform.active) return;
        const b = S.transform.bounds;
        const x = parseFloat(document.getElementById("tfX")?.value);
        const y = parseFloat(document.getElementById("tfY")?.value);
        const w = parseFloat(document.getElementById("tfW")?.value);
        const h = parseFloat(document.getElementById("tfH")?.value);
        const r = parseFloat(document.getElementById("tfR")?.value);
        if (!isNaN(x)) b.x = Math.round(x);
        if (!isNaN(y)) b.y = Math.round(y);
        if (!isNaN(w) && w >= 4) b.w = Math.round(w);
        if (!isNaN(h) && h >= 4) b.h = Math.round(h);
        if (!isNaN(r)) S.transform.rotation = r * Math.PI / 180;
        _redraw();
    };
    ["tfX", "tfY", "tfW", "tfH", "tfR"].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener("change", _tfApply);
        el.addEventListener("keydown", e => {
            if (e.key === "Enter") { e.preventDefault(); _tfApply(); el.blur(); }
            if (e.key === "Escape") { e.preventDefault(); el.blur(); }
        });
    });

    // Mode is now always "Create" — pipeline auto-detects from canvas state
    S.studioMode = "Create";
    S.inpaintMode = "Inpaint";

    // Region panel buttons
    document.getElementById("regionAdd")?.addEventListener("click", () => {
        // No region cap. `if (S.regions.length >= 8) return;` lived here: a
        // bare early return with no constant, no message and no server-side
        // equivalent, so the ninth click on an enabled button did nothing at
        // all and said nothing about why.
        C.addRegion("Region " + S._nextRegionId);
        renderRegionPanel(); _redraw();
    });
    document.getElementById("regionClearAll")?.addEventListener("click", async () => {
        if (!S.regions.length) return;
        if (!(await studioConfirm(_i18n("canvas.regions.removeAllConfirm", "Remove all regions?"),
            { confirm: _i18n("dialog.removeAll", "Remove all"), danger: true }))) return;
        S.regions = []; S.activeRegionId = null; S._nextRegionId = 1; S.regionMode = false;
        renderRegionPanel(); _redraw();
    });

    // Panel tabs
    document.querySelectorAll("#panelTabs .panel-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            document.querySelectorAll("#panelTabs .panel-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".panel-page").forEach(p => p.classList.remove("active"));
            tab.classList.add("active");
            document.getElementById("page-" + tab.dataset.panel)?.classList.add("active");
        });
    });

    // HSV Color Picker (replaces native picker)
    bindColorPicker();

    // Collapse sections
    document.querySelectorAll(".collapse-header").forEach(h => {
        h.addEventListener("click", () => {
            const body = h.nextElementSibling;
            if (body) body.classList.toggle("collapsed");
            h.querySelector(".collapse-arrow")?.classList.toggle("collapsed");
        });
    });

    // Layer actions
    // ---- Masks panel actions (M1). Each acts on the mask the Mask tool
    // paints (the Inpaint mask when none is chosen).
    const _afterMaskAction = () => { renderMaskPanel(); renderHistoryPanel(); _syncMaskTargetLabel(); _updateMaskToggleUI(); _redraw(); };
    document.getElementById("maskNew")?.addEventListener("click", () => {
        C.createMask(); setTool("mask"); _afterMaskAction();
    });
    document.getElementById("maskFromSelection")?.addEventListener("click", () => {
        if (!C.saveSelectionAsMask()) { window.showToast?.("Make a selection first", "info"); return; }
        setTool("mask"); _afterMaskAction();
    });
    document.getElementById("maskFromWord")?.addEventListener("click", () => _openWordMaskDialog());
    document.getElementById("maskFromRange")?.addEventListener("click", e => _openRangeMenu(e.currentTarget));
    document.getElementById("maskToSelection")?.addEventListener("click", e => {
        C.selectionStep("Select: Load " + C.maskTargetEntry().name, () => C.loadMaskAsSelection(S.maskTarget, _selectionModeOf(e)));
        if (S.selection.active) startMarchingAnts(); else stopMarchingAnts();
        renderHistoryPanel(); _redraw();
    });
    document.getElementById("maskDupe")?.addEventListener("click", () => {
        C.duplicateMask(S.maskTarget); setTool("mask"); _afterMaskAction();
    });
    document.getElementById("maskInvert")?.addEventListener("click", () => {
        C.invertMask(S.maskTarget); _afterMaskAction();
    });
    document.getElementById("maskDel")?.addEventListener("click", () => {
        if (S.maskTarget == null) {
            if (S.editingMask) C.clearMask(null);
            _afterMaskAction();
            return;
        }
        C.deleteMask(S.maskTarget); _afterMaskAction();
    });

    document.getElementById("layerAdd")?.addEventListener("click", () => {
        C.saveStructuralUndo("Add layer");
        const L = C.makeLayer("Layer " + (S.layers.length), "paint");
        S.layers.splice(S.activeLayerIdx + 1, 0, L);
        S.activeLayerIdx++;
        renderLayerPanel(); renderHistoryPanel(); _redraw();
        window.Education?.maybeShowTip?.("layers");
    });
    document.getElementById("layerDel")?.addEventListener("click", () => {
        if (S.layers.length <= 1) return;
        C.saveStructuralUndo("Delete layer");
        S.layers.splice(S.activeLayerIdx, 1);
        if (S.activeLayerIdx >= S.layers.length) S.activeLayerIdx = S.layers.length - 1;
        renderLayerPanel(); renderHistoryPanel(); _redraw();
    });
    document.getElementById("layerDupe")?.addEventListener("click", () => {
        const src = C.activeLayer(); if (!src || !src.canvas) return;
        C.saveStructuralUndo("Duplicate layer");
        const L = C.makeLayer(src.name + " copy", src.type);
        L.ctx.drawImage(src.canvas, 0, 0);
        L.opacity = src.opacity; L.blendMode = src.blendMode;
        S.layers.splice(S.activeLayerIdx + 1, 0, L);
        S.activeLayerIdx++;
        renderLayerPanel(); renderHistoryPanel(); _redraw();
    });
    document.getElementById("layerUp")?.addEventListener("click", () => {
        if (S.activeLayerIdx >= S.layers.length - 1) return;
        C.saveStructuralUndo("Move layer up");
        const tmp = S.layers[S.activeLayerIdx];
        S.layers[S.activeLayerIdx] = S.layers[S.activeLayerIdx + 1];
        S.layers[S.activeLayerIdx + 1] = tmp;
        S.activeLayerIdx++;
        renderLayerPanel(); renderHistoryPanel(); _redraw();
    });
    document.getElementById("layerDown")?.addEventListener("click", () => {
        if (S.activeLayerIdx <= 0) return;
        C.saveStructuralUndo("Move layer down");
        const tmp = S.layers[S.activeLayerIdx];
        S.layers[S.activeLayerIdx] = S.layers[S.activeLayerIdx - 1];
        S.layers[S.activeLayerIdx - 1] = tmp;
        S.activeLayerIdx--;
        renderLayerPanel(); renderHistoryPanel(); _redraw();
    });
    document.getElementById("layerMerge")?.addEventListener("click", () => {
        if (S.activeLayerIdx <= 0) return;
        const top = S.layers[S.activeLayerIdx];
        const bot = S.layers[S.activeLayerIdx - 1];
        if (!top.canvas || !bot.canvas) return;
        C.saveStructuralUndo("Merge down");
        bot.ctx.globalCompositeOperation = top.blendMode || "source-over";
        bot.ctx.globalAlpha = top.opacity;
        bot.ctx.drawImage(top.canvas, 0, 0);
        bot.ctx.globalCompositeOperation = "source-over";
        bot.ctx.globalAlpha = 1;
        S.layers.splice(S.activeLayerIdx, 1);
        S.activeLayerIdx--;
        renderLayerPanel(); renderHistoryPanel(); _redraw();
    });

    // Save / Export button
    document.getElementById("layerSave")?.addEventListener("click", e => {
        showSaveMenu(e.currentTarget);
    });

    // Adjustment layer buttons
    try {
        const adjNames = { brightness: "Brightness/Contrast", hue: "Hue/Saturation", levels: "Levels" };

        ["Brightness", "Hue", "Levels"].forEach(type => {
            const id = "layerAdd" + type.charAt(0).toUpperCase() + type.slice(1);
            const typeKey = type.toLowerCase();
            const el = document.getElementById(id);
            el?.addEventListener("click", () => {
                C.saveStructuralUndo("Add " + (adjNames[typeKey] || typeKey));
                const L = C.makeAdjustLayer(adjNames[typeKey] || typeKey, typeKey);
                const insertIdx = S.activeLayerIdx + 1;
                S.layers.splice(insertIdx, 0, L);
                S.activeLayerIdx = insertIdx;
                renderLayerPanel(); renderHistoryPanel(); _redraw();
            });
        });
    } catch (e) { console.error("[StudioUI] Adjustment button setup error:", e); }

    // Symmetry toggle
    try {
        const symBtns = document.querySelectorAll("[data-sym]");
        symBtns.forEach(btn => {
            btn.addEventListener("click", () => {
                const mode = btn.dataset.sym;
                if (window.StudioCore) window.StudioCore.state.symmetry = mode;
                document.querySelectorAll("[data-sym]").forEach(b => b.classList.toggle("active", b.dataset.sym === mode));
                // Show/hide axes scrub for radial mode
                const axesScrub = document.getElementById("symAxesScrub");
                if (axesScrub) axesScrub.style.display = mode === "radial" ? "" : "none";
                _redraw();
            });
        });
    } catch (e) { console.error("[StudioUI] Symmetry setup error:", e); }

    // Eyedropper merged toggle
    document.getElementById("sampleMergedBtn")?.addEventListener("click", () => {
        S.sampleMerged = !S.sampleMerged;
        document.getElementById("sampleMergedBtn")?.classList.toggle("active", S.sampleMerged);
    });
    // CT12: Fill's Contiguous toggle (on: the connected area; off: every
    // matching pixel in the layer, or in the selection).
    document.getElementById("fillContiguousBtn")?.addEventListener("click", () => {
        S.fillContiguous = S.fillContiguous === false;
        document.getElementById("fillContiguousBtn")?.classList.toggle("active", S.fillContiguous);
    });

    // Crop ratio presets
    document.querySelectorAll("[data-cropratio]").forEach(btn => {
        btn.addEventListener("click", () => {
            const val = btn.dataset.cropratio;
            if (val === "0") {
                // Free crop
                document.querySelectorAll("[data-cropratio]").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                S._cropRatio = 0;
                S._cropPortrait = false;
                return;
            }
            // Parse W:H ratio
            const parts = val.split(":").map(Number);
            if (parts.length !== 2 || isNaN(parts[0]) || isNaN(parts[1])) return;
            const ratio = parts[0] / parts[1];
            const isSquare = Math.abs(ratio - 1) < 0.01;

            // Re-clicking active ratio swaps orientation (like AR selector)
            if (btn.classList.contains("active") && !isSquare) {
                S._cropPortrait = !S._cropPortrait;
                S._cropRatio = S._cropPortrait ? (1 / ratio) : ratio;
                // Swap label to show current orientation
                const sep = S._cropPortrait ? ":" : ":";
                btn.textContent = S._cropPortrait ? parts[1] + sep + parts[0] : parts[0] + sep + parts[1];
                return;
            }

            // Fresh selection
            document.querySelectorAll("[data-cropratio]").forEach(b => {
                b.classList.remove("active");
                // Reset all labels to canonical
                const bv = b.dataset.cropratio;
                if (bv !== "0" && bv.includes(":")) b.textContent = bv;
            });
            btn.classList.add("active");
            S._cropPortrait = false;
            S._cropRatio = ratio;
        });
    });

    // Brush falloff mode buttons
    document.querySelectorAll("[data-falloff]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-falloff]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            S.brushFalloff = btn.dataset.falloff;
        });
    });

    // History undo/redo buttons
    document.getElementById("historyUndo")?.addEventListener("click", () => {
        C.undo(); renderLayerPanel(); renderHistoryPanel(); _redraw();
    });
    document.getElementById("historyRedo")?.addEventListener("click", () => {
        C.redo(); renderLayerPanel(); renderHistoryPanel(); _redraw();
    });

    // App tabs
    document.querySelectorAll("#appTabs button").forEach(tab => {
        tab.addEventListener("click", () => {
            document.querySelectorAll("#appTabs button").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".app-page").forEach(p => p.classList.remove("active"));
            tab.classList.add("active");
            document.getElementById("app-" + tab.dataset.app)?.classList.add("active");
        });
    });
}

// ========================================================================
// BOOT
// ========================================================================
function bootUI() {
    const el = document.getElementById("studio-canvas");
    if (!el) {
        console.error("[StudioUI] Canvas element not found");
        return;
    }

    // Hide canvas until layout settles to prevent flash of unsized canvas
    el.style.visibility = "hidden";

    // Boot core
    C.boot(el);

    // Wire everything
    bindCanvas();
    bindToolbar();
    bindKeys();

    // Mask mode toggle button
    document.querySelectorAll("[data-mask-operation]").forEach(button => button.addEventListener("click", () => {
        if (S.drawing) C.abortStroke();
        S.maskOperation = button.dataset.maskOperation;
        _saveToolSettings("mask"); _redraw();
    }));
    document.getElementById("maskOverlayToggle")?.addEventListener("change", e => {
        // The mask on show: the Mask tool's target, else the Inpaint mask.
        C.shownMask().visible = e.target.checked; _redraw(); renderMaskPanel();
        if (window.StudioRecovery) window.StudioRecovery.scheduleCapture();
    });
    // The bar's Clear clears what the Mask tool paints; the inpaint bar's
    // Clear clears what the next inpaint sends -- the selected mask (M3).
    document.getElementById("maskClearBtn")?.addEventListener("click", () => {
        C.clearMask(S.editingMask ? S.maskTarget : null); renderHistoryPanel(); renderMaskPanel(); _redraw();
    });
    document.getElementById("clearMaskBtn")?.addEventListener("click", () => {
        C.clearMask(S.maskTarget); renderHistoryPanel(); renderMaskPanel(); _redraw();
    });

    // Initialize mask mode state
    S._userMaskMode = !!S._userMaskMode;

    // Initial sync
    setTool(S.tool || "brush");
    syncCanvasToViewport();
    C.zoomFit();
    updateStatus();
    renderLayerPanel();
    renderHistoryPanel();
    updateRegionVisibility();
    renderRegionPanel();
    updateColorUI();
    _updateHSVFromColor(S.color);
    _drawHueWheel();
    _drawSVSquare();
    // Pressure is restored with its image tool; Mask always forces it off.
    S.showGrid = false;            // off until _applyDefaults loads saved state (prevents flash)
    // Hide the CSS grid div — grid is now drawn on canvas
    const cssGrid = document.querySelector(".canvas-grid");
    if (cssGrid) cssGrid.style.display = "none";
    _redraw();

    // Wait for viewport dimensions to stabilize before revealing canvas.
    // contain:strict can cause getBoundingClientRect to return intermediate
    // sizes during layout — wait until two consecutive frames agree.
    (function waitForLayout(lastW, lastH, n) {
        requestAnimationFrame(() => {
            const vp = document.getElementById("studio-viewport");
            const rect = vp ? vp.getBoundingClientRect() : null;
            const w = rect ? Math.round(rect.width) : 0;
            const h = rect ? Math.round(rect.height) : 0;
            if (n < 15 && (w < 10 || h < 10 || w !== lastW || h !== lastH)) {
                waitForLayout(w, h, n + 1);
                return;
            }
            syncCanvasToViewport();
            C.zoomFit();
            updateStatus();
            _redraw();
            S.canvas.style.visibility = "";
        });
    })(0, 0, 0);

    // Boot-phase ResizeObserver: catches layout shifts after reveal
    // (disconnects after first resize to avoid composite glitches on pointer events)
    const _bootVP = document.getElementById("studio-viewport");
    if (_bootVP && typeof ResizeObserver !== "undefined") {
        const _bootRO = new ResizeObserver(() => {
            syncCanvasToViewport();
            C.zoomFit();
            updateStatus();
            _redraw();
            _bootRO.disconnect();
        });
        _bootRO.observe(_bootVP);
        // Safety: disconnect after 2s regardless
        setTimeout(() => _bootRO.disconnect(), 2000);
    }

    // Manual resize on window resize only — no persistent ResizeObserver
    // (ResizeObserver was causing composite glitches on pointer events)
    window.addEventListener("resize", () => {
        // Preserve user's zoom/pan across resize. zoom is in CSS units, so
        // scale ox/oy by the CSS dim ratio — NOT the buffer ratio. That
        // matters because devicePixelRatio can change (e.g. moving the
        // window between monitors with different scaling) and we don't
        // want the doc to visually shift just because the buffer changed.
        const oldCSSW = S.viewportCssW || (S.canvas ? S.canvas.clientWidth : 0);
        const oldCSSH = S.viewportCssH || (S.canvas ? S.canvas.clientHeight : 0);
        syncCanvasToViewport();
        const newCSSW = S.viewportCssW || (S.canvas ? S.canvas.clientWidth : 0);
        const newCSSH = S.viewportCssH || (S.canvas ? S.canvas.clientHeight : 0);
        if (oldCSSW > 0 && oldCSSH > 0 && newCSSW > 0 && newCSSH > 0) {
            S.zoom.ox *= (newCSSW / oldCSSW);
            S.zoom.oy *= (newCSSH / oldCSSH);
        }
        updateStatus(); _redraw();
    });

    console.log("[StudioUI] Boot complete");
}

// Auto-boot
if (document.getElementById("studio-canvas")) {
    bootUI();
} else {
    let _attempts = 0;
    const _poll = setInterval(() => {
        if (document.getElementById("studio-canvas") || _attempts++ > 50) {
            clearInterval(_poll);
            bootUI();
        }
    }, 400);
}

// Expose for app.js integration
window.StudioUI = {
    redraw: _redraw,
    openPSD: openPSD,
    onAfterRedraw: _onAfterRedraw,
    offAfterRedraw: _offAfterRedraw,
    setTool,
    renderLayerPanel,
    renderMaskPanel,
    // Extras: the Gallery's Words panel opens From words with a word chosen.
    openWordMaskDialog: _openWordMaskDialog,
    renderHistoryPanel,
    renderRegionPanel,
    updateRegionVisibility,
    updateStatus,
    syncCanvasToViewport,
    syncCtxBar: _syncCtxBar,
    startMarchingAnts,
    stopMarchingAnts,
    updateColorUI,
    saveFlattened,
    savePSD,
    showSaveMenu
};

console.log("[StudioUI] Module loaded — Phase 2 DOM integration");

})();
