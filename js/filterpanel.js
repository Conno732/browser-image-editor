"use strict";

// Filters and adjustments open in a floating window instead of a modal
// dialog: no dimmed background, draggable by its title bar, closed with X,
// Cancel or Esc. While it's open the active layer is drawn with the filter
// previewed on top, but the layer's pixels don't change until Apply, so you
// can keep painting; the preview catches up after each stroke. Only one
// window at a time: opening another filter replaces it.
const FilterPanel = {
  key: null,
  def: null,
  values: null,
  el: null,
  preview: null,     // { layer, src, rev, sel, canvas } for the active layer
  showPreview: true,
  _last: {},         // values used last time, per filter
  _raf: 0,
  POS_KEY: "pixel.filterPanelPos",

  isOpen() { return !!this.el; },

  open(key) {
    const def = Filters.defs[key];
    const layer = Editor.activeLayer();
    if (!def || !layer) return;
    if (!Filters.layerRegion(layer, Editor.selection)) { UI.setHint("Selection does not overlap the active layer."); return; }
    this.close();
    Transform.apply();
    this.key = key;
    this.def = def;
    this.values = {};
    def.params.forEach(p => { this.values[p.k] = p.v; });
    Object.assign(this.values, this._last[key] || {});
    this.showPreview = true;
    this._build();
    this.refresh();
  },

  close() {
    cancelAnimationFrame(this._raf);
    if (this.el) this.el.remove();
    this.el = null;
    this.key = this.def = this.values = this.preview = null;
    if (Editor.doc) Editor.render();
  },

  // Bake the filter into the active layer as one undoable step.
  apply() {
    const layer = Editor.activeLayer();
    if (!layer || !this.def) return;
    const region = Filters.layerRegion(layer, Editor.selection);
    if (!region) { UI.setHint("Selection does not overlap the active layer."); return; }
    const def = this.def, values = { ...this.values };
    this._last[this.key] = values;
    this.close();
    History.record(def.title);
    const img = layer.ctx.getImageData(region.x, region.y, region.w, region.h);
    Editor.editInSelection(layer, () => layer.ctx.putImageData(def.fn(img, values) || img, region.x, region.y));
    Editor.render();
    UI.refreshLayers();
  },

  // ---- preview ----------------------------------------------------------------------

  refresh() {
    cancelAnimationFrame(this._raf);
    this._raf = requestAnimationFrame(() => this._compute());
  },

  _compute() {
    const layer = Editor.activeLayer();
    if (!this.def || !layer) return;
    History.track(layer.ctx); // so edits to the layer are noticed
    const region = Filters.layerRegion(layer, Editor.selection);
    let canvas = null;
    if (region) {
      canvas = this.preview && this.preview.canvas;
      if (!canvas || canvas.width !== layer.canvas.width || canvas.height !== layer.canvas.height) {
        canvas = Utils.createCanvas(layer.canvas.width, layer.canvas.height);
      }
      const ctx = canvas.getContext("2d");
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(layer.canvas, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      const img = layer.ctx.getImageData(region.x, region.y, region.w, region.h);
      ctx.putImageData(this.def.fn(img, this.values) || img, region.x, region.y);
      Editor.keepInsideSelection(canvas, layer.canvas, layer.x, layer.y);
    }
    this.preview = { layer, src: layer.canvas, rev: layer.ctx.__rev, sel: this._selKey(), canvas };
    Editor.render();
  },

  _selKey() {
    const s = Editor.selection;
    return s ? `${s.x},${s.y},${s.w},${s.h},${s.poly ? s.poly.length + ":" + s.poly[0].x + ":" + s.poly[0].y : ""},${s.rects ? s.rects.length + ":" + s.edges.length : ""}` : "";
  },

  // What the renderer should draw for this layer instead of its own pixels,
  // or null to draw the layer as it is.
  canvasFor(layer) {
    if (!this.el || !this.showPreview || layer !== Editor.activeLayer()) return null;
    const p = this.preview;
    const fresh = p && p.layer === layer && p.src === layer.canvas &&
      p.rev === layer.ctx.__rev && p.sel === this._selKey();
    if (fresh) return p.canvas;
    // the layer changed (or another one became active): show it as it is
    // until the preview is recomputed, but not in the middle of a stroke
    if (!Editor.pointerDown) this.refresh();
    return null;
  },

  // ---- window ---------------------------------------------------------------------------

  _build() {
    const el = document.createElement("div");
    el.id = "filter-panel";
    el.innerHTML = `
      <div class="fp-head"><span class="fp-title"></span><button type="button" class="fp-x" title="Close (Esc)">×</button></div>
      <div class="fp-body"></div>
      <div class="fp-foot">
        <label class="fp-toggle"><input type="checkbox" checked> Preview</label>
        <span class="spacer"></span>
        <button type="button" class="fp-reset">Reset</button>
        <button type="button" class="fp-cancel">Cancel</button>
        <button type="button" class="fp-apply primary">Apply</button>
      </div>`;
    el.querySelector(".fp-title").textContent = this.def.title;
    const body = el.querySelector(".fp-body");
    const changed = () => this.refresh();
    for (const p of this.def.params) {
      const row = document.createElement("div");
      row.className = "filter-param";
      const label = document.createElement("span");
      label.className = "lbl";
      label.textContent = p.label;
      row.appendChild(label);
      if (p.type === "color") {
        const input = document.createElement("input");
        input.type = "color";
        input.value = this.values[p.k];
        input.addEventListener("input", () => { this.values[p.k] = input.value; changed(); });
        row.appendChild(input);
      } else {
        const input = document.createElement("input");
        Object.assign(input, { type: "range", min: p.min, max: p.max, step: p.step });
        input.value = this.values[p.k];
        const val = document.createElement("span");
        val.className = "val";
        val.textContent = this.values[p.k];
        input.addEventListener("input", () => { this.values[p.k] = +input.value; val.textContent = input.value; changed(); });
        row.append(input, val);
      }
      body.appendChild(row);
    }
    el.querySelector(".fp-x").addEventListener("click", () => this.close());
    el.querySelector(".fp-cancel").addEventListener("click", () => this.close());
    el.querySelector(".fp-apply").addEventListener("click", () => this.apply());
    el.querySelector(".fp-reset").addEventListener("click", () => {
      const key = this.key;
      delete this._last[key];
      this.open(key);
    });
    el.querySelector(".fp-toggle input").addEventListener("change", (e) => {
      this.showPreview = e.target.checked;
      Editor.render();
    });
    document.body.appendChild(el);
    this.el = el;
    this._place();
    this._draggable(el.querySelector(".fp-head"));
  },

  // Where it was last left, kept on screen; first time, beside the layers panel.
  _place() {
    const el = this.el;
    let pos = null;
    try { pos = JSON.parse(localStorage.getItem(this.POS_KEY) || "null"); } catch (err) {}
    if (!pos) {
      const side = document.getElementById("sidebar").getBoundingClientRect();
      pos = { x: side.left - el.offsetWidth - 16, y: 96 };
    }
    this._moveTo(pos.x, pos.y);
  },

  _moveTo(x, y) {
    const el = this.el;
    x = Math.max(0, Math.min(window.innerWidth - el.offsetWidth, x));
    y = Math.max(0, Math.min(window.innerHeight - 40, y));
    el.style.left = x + "px";
    el.style.top = y + "px";
  },

  _draggable(handle) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const r = this.el.getBoundingClientRect();
      const ox = e.clientX - r.left, oy = e.clientY - r.top;
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      const move = (ev) => this._moveTo(ev.clientX - ox, ev.clientY - oy);
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        const b = this.el.getBoundingClientRect();
        try { localStorage.setItem(this.POS_KEY, JSON.stringify({ x: b.left, y: b.top })); } catch (err) {}
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      e.preventDefault();
    });
  },
};
