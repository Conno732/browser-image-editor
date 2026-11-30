"use strict";

const Editor = {
  doc: null,                 // { width, height, layers: [bottom..top], active }
  view: { zoom: 1, panX: 0, panY: 0 },
  selection: null,           // { x, y, w, h } in document coords
  projectName: null,
  dirty: false,              // edits since the last save or load
  suggestedName: null,       // autosave name for an unsaved document
  pointerDown: false,        // a gesture is in progress (autosave waits)
  canvas: null,
  ctx: null,
  checker: null,
  dpr: window.devicePixelRatio || 1,
  pointer: { x: 0, y: 0, sx: 0, sy: 0, over: false }, // doc + screen coords of cursor

  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    const pat = Utils.createCanvas(16, 16);
    const pctx = pat.getContext("2d");
    pctx.fillStyle = "#3a3a42"; pctx.fillRect(0, 0, 16, 16);
    pctx.fillStyle = "#4a4a54"; pctx.fillRect(0, 0, 8, 8); pctx.fillRect(8, 8, 8, 8);
    this.checker = this.ctx.createPattern(pat, "repeat");
    this.resizeView();
  },

  resizeView() {
    const wrap = this.canvas.parentElement;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(wrap.clientWidth * this.dpr));
    this.canvas.height = Math.max(1, Math.round(wrap.clientHeight * this.dpr));
    this.render();
  },

  // ---- document lifecycle ----------------------------------------------

  newDocument(w, h, background) {
    if (this.doc && this.projectName) History.persist(); // captured now, written in the background
    this.doc = { width: w, height: h, layers: [], active: 0, pristine: true };
    const layer = this.createLayer("Background");
    if (background && background !== "transparent") {
      layer.ctx.fillStyle = background;
      layer.ctx.fillRect(0, 0, w, h);
    }
    this.doc.layers.push(layer);
    this.selection = null;
    this.projectName = null;
    this.suggestedName = null;
    this.dirty = false;
    Autosave.state = "";
    History.clear();
    this.fitView();
    UI.refreshAll();
  },

  fromImage(img, name) {
    this.newDocument(img.naturalWidth || img.width, img.naturalHeight || img.height, "transparent");
    const layer = this.doc.layers[0];
    layer.name = name || "Background";
    layer.ctx.drawImage(img, 0, 0);
    this.doc.pristine = false;
    this.suggestedName = name || null;
    this.dirty = true; // an opened image goes into the gallery too
    Autosave.schedule();
    this.render();
    UI.refreshAll();
  },

  // A new, untouched, unsaved document: opening an image should replace it.
  isPristine() {
    return !!(this.doc && this.doc.pristine && !this.projectName);
  },

  addImageAsLayer(img, name) {
    if (!this.doc) { this.fromImage(img, name); return; }
    History.record("Place image");
    const layer = this.createLayer(name || "Image");
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const scale = Math.min(1, this.doc.width / iw, this.doc.height / ih);
    const w = iw * scale, h = ih * scale;
    layer.ctx.drawImage(img, (this.doc.width - w) / 2, (this.doc.height - h) / 2, w, h);
    this.doc.layers.splice(this.doc.active + 1, 0, layer);
    this.doc.active++;
    this.render();
    UI.refreshAll();
  },

  createLayer(name, w, h) {
    w = w || this.doc.width;
    h = h || this.doc.height;
    const canvas = Utils.createCanvas(w, h);
    return {
      id: Utils.uid(),
      name,
      canvas,
      ctx: canvas.getContext("2d", { willReadFrequently: true }),
      x: 0, y: 0,
      visible: true,
      opacity: 1,
      blend: "source-over",
    };
  },

  activeLayer() {
    return this.doc ? this.doc.layers[this.doc.active] : null;
  },

  // ---- layer operations ---------------------------------------------------

  addLayer() {
    if (!this.doc) return;
    History.record("New layer");
    const layer = this.createLayer("Layer " + (this.doc.layers.length + 1));
    this.doc.layers.splice(this.doc.active + 1, 0, layer);
    this.doc.active++;
    this.render();
    UI.refreshAll();
  },

  duplicateLayer() {
    const src = this.activeLayer();
    if (!src) return;
    History.record("Duplicate layer");
    const copy = {
      ...src,
      id: Utils.uid(),
      name: src.name + " copy",
      canvas: Utils.cloneCanvas(src.canvas),
    };
    copy.ctx = copy.canvas.getContext("2d", { willReadFrequently: true });
    this.doc.layers.splice(this.doc.active + 1, 0, copy);
    this.doc.active++;
    this.render();
    UI.refreshAll();
  },

  deleteLayer() {
    if (!this.doc || this.doc.layers.length <= 1) return;
    History.record("Delete layer");
    this.doc.layers.splice(this.doc.active, 1);
    this.doc.active = Math.max(0, this.doc.active - 1);
    this.render();
    UI.refreshAll();
  },

  mergeDown() {
    if (!this.doc || this.doc.active === 0) return;
    History.record("Merge down");
    const top = this.doc.layers[this.doc.active];
    const bottom = this.doc.layers[this.doc.active - 1];
    bottom.ctx.save();
    bottom.ctx.globalAlpha = top.opacity;
    bottom.ctx.globalCompositeOperation = top.blend;
    bottom.ctx.drawImage(top.canvas, top.x - bottom.x, top.y - bottom.y);
    bottom.ctx.restore();
    this.doc.layers.splice(this.doc.active, 1);
    this.doc.active--;
    this.render();
    UI.refreshAll();
  },

  flattenImage() {
    if (!this.doc || this.doc.layers.length <= 1) return;
    History.record("Flatten");
    const flat = this.createLayer("Background");
    flat.ctx.drawImage(this.flattenToCanvas(), 0, 0);
    this.doc.layers = [flat];
    this.doc.active = 0;
    this.render();
    UI.refreshAll();
  },

  // Merge every visible layer into one, in the lowest visible layer's slot.
  // Hidden layers are kept as they are.
  mergeVisible() {
    if (!this.doc) return;
    const layers = this.doc.layers;
    const visible = layers.filter(l => l.visible);
    if (visible.length < 2) return;
    History.record("Merge visible");
    const merged = this.createLayer("Merged");
    merged.ctx.drawImage(this.flattenToCanvas(), 0, 0);
    const at = layers.indexOf(visible[0]);
    this.doc.layers = layers.flatMap((l, i) => i === at ? [merged] : (l.visible ? [] : [l]));
    this.doc.active = this.doc.layers.indexOf(merged);
    this.render();
    UI.refreshAll();
  },

  // Copy the selection (or the whole layer) of the active layer to the
  // system clipboard as a PNG. With cut, the copied pixels are then cleared.
  copySelection(cut) {
    const layer = this.activeLayer();
    if (!layer) return;
    const s = this.selection ? Utils.roundRect(this.selection)
      : { x: layer.x, y: layer.y, w: layer.canvas.width, h: layer.canvas.height };
    const c = Utils.createCanvas(s.w, s.h);
    c.getContext("2d").drawImage(layer.canvas, layer.x - s.x, layer.y - s.y);
    const png = new Promise(res => c.toBlob(res, "image/png"));
    if (!navigator.clipboard || !window.ClipboardItem) {
      UI.setHint("Clipboard isn't available here. Open the app through the local server.");
      return;
    }
    navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).then(() => {
      if (cut) {
        History.record("Cut");
        layer.ctx.clearRect(s.x - layer.x, s.y - layer.y, s.w, s.h);
        this.render();
        UI.refreshLayers();
      }
      UI.setHint(cut ? "Cut to clipboard." : "Copied to clipboard.");
    }, () => UI.setHint("Couldn't write to the clipboard."));
  },

  // Print the flattened image through a hidden frame.
  print() {
    if (!this.doc) return;
    const url = this.flattenToCanvas().toDataURL("image/png");
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
    frame.srcdoc = `<style>@page{margin:0}html,body{margin:0;height:100%}` +
      `img{display:block;max-width:100%;max-height:100%;margin:auto}</style><img src="${url}">`;
    frame.onload = () => {
      frame.contentWindow.print();
      setTimeout(() => frame.remove(), 1000);
    };
    document.body.appendChild(frame);
  },

  // Move the layer at index `from` so it ends up at index `to`, selected.
  reorderLayer(from, to) {
    if (!this.doc) return;
    const arr = this.doc.layers;
    to = Math.max(0, Math.min(arr.length - 1, to));
    if (from === to || from < 0 || from >= arr.length) return;
    History.record("Reorder layer");
    const [moved] = arr.splice(from, 1);
    arr.splice(to, 0, moved);
    this.doc.active = to; // the dragged layer is selected
    this.render();
    UI.refreshAll();
  },

  moveLayer(dir) {
    if (!this.doc) return;
    const i = this.doc.active, j = i + dir;
    if (j < 0 || j >= this.doc.layers.length) return;
    History.record("Reorder layer");
    const arr = this.doc.layers;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    this.doc.active = j;
    this.render();
    UI.refreshAll();
  },

  setActive(i) {
    if (!this.doc || i < 0 || i >= this.doc.layers.length) return;
    if (i !== this.doc.active) Transform.apply();
    this.doc.active = i;
    UI.refreshLayers();
  },

  // Composite all visible layers into one document-sized canvas.
  flattenToCanvas() {
    const c = Utils.createCanvas(this.doc.width, this.doc.height);
    const ctx = c.getContext("2d");
    for (const l of this.doc.layers) {
      if (!l.visible) continue;
      ctx.globalAlpha = l.opacity;
      ctx.globalCompositeOperation = l.blend;
      ctx.drawImage(l.canvas, l.x, l.y);
      if (Transform.active && Transform.active.layer === l) Transform.drawContent(ctx);
    }
    return c;
  },

  // ---- text -----------------------------------------------------------------

  addTextLayer(point, opts) {
    if (!this.doc) return;
    History.record("Add text");
    // the layer is sized to the text itself, so text running past the
    // document edge is kept (just not shown) instead of being cut off
    const font = `${opts.italic ? "italic " : ""}${opts.bold ? "bold " : ""}${opts.size}px "${opts.family}"`;
    const lines = opts.text.split("\n");
    const lineHeight = opts.size * 1.25;
    const m = Utils.createCanvas(1, 1).getContext("2d");
    m.font = font;
    let left = 0, right = 1, top = opts.size, bottom = opts.size * 0.3;
    lines.forEach((line, i) => {
      const t = m.measureText(line || " ");
      left = Math.max(left, t.actualBoundingBoxLeft || 0);
      right = Math.max(right, t.actualBoundingBoxRight || t.width);
      if (i === 0) top = Math.max(top * 0.8, t.actualBoundingBoxAscent || opts.size);
      if (i === lines.length - 1) bottom = Math.max(bottom, t.actualBoundingBoxDescent || 0);
    });
    const pad = Math.ceil(opts.size * 0.25) + 2;
    const x0 = Math.floor(point.x - left - pad), y0 = Math.floor(point.y - top - pad);
    const w = Math.ceil(left + right + pad * 2), h = Math.ceil(top + (lines.length - 1) * lineHeight + bottom + pad * 2);
    const layer = this.createLayer(lines[0].slice(0, 16) || "Text", w, h);
    layer.x = x0;
    layer.y = y0;
    const ctx = layer.ctx;
    ctx.font = font;
    ctx.fillStyle = opts.color;
    ctx.textBaseline = "alphabetic";
    lines.forEach((line, i) => ctx.fillText(line, point.x - x0, point.y - y0 + i * lineHeight));
    this.doc.layers.splice(this.doc.active + 1, 0, layer);
    this.doc.active++;
    this.render();
    UI.refreshAll();
  },

  // ---- selection --------------------------------------------------------------

  selectAll() {
    if (!this.doc) return;
    this.selection = { x: 0, y: 0, w: this.doc.width, h: this.doc.height };
    this.render();
  },

  deselect() {
    this.selection = null;
    this.render();
  },

  deleteSelectionContents() {
    const layer = this.activeLayer();
    if (!layer || !this.selection) return;
    History.record("Delete selection");
    const s = Utils.roundRect(this.selection);
    layer.ctx.clearRect(s.x - layer.x, s.y - layer.y, s.w, s.h);
    this.render();
    UI.refreshLayers();
  },

  // ---- document transforms ------------------------------------------------------
  // Layers keep everything, including what hangs outside the document; these
  // transform each layer whole and the document edge only decides what shows.

  // Swap a layer's bitmap for a new one at doc position (x, y).
  _setLayerCanvas(layer, c, x, y) {
    layer.canvas = c;
    layer.ctx = c.getContext("2d", { willReadFrequently: true });
    layer.x = Math.round(x);
    layer.y = Math.round(y);
  },

  // Grow a layer's bitmap so the rect r (in the layer's own pixel space) fits,
  // keeping its content, with some margin so a stroke doesn't regrow on every
  // dab. Stays within one document size beyond each edge. Extra canvases
  // (a stroke's scratch copies) grow the same way. Returns
  // { dx, dy, canvases } (the shift added to layer-space coordinates), or
  // null if nothing changed.
  growLayer(layer, r, extras = []) {
    const cw = layer.canvas.width, ch = layer.canvas.height;
    if (r.x >= 0 && r.y >= 0 && r.x + r.w <= cw && r.y + r.h <= ch) return null;
    const M = 256, W = this.doc.width, H = this.doc.height;
    const lx = layer.x, ly = layer.y;
    const x0 = Math.min(lx, Math.max(-W, Math.floor(lx + r.x) - M));
    const y0 = Math.min(ly, Math.max(-H, Math.floor(ly + r.y) - M));
    const x1 = Math.max(lx + cw, Math.min(2 * W, Math.ceil(lx + r.x + r.w) + M));
    const y1 = Math.max(ly + ch, Math.min(2 * H, Math.ceil(ly + r.y + r.h) + M));
    if (x0 === lx && y0 === ly && x1 - x0 === cw && y1 - y0 === ch) return null;
    const dx = lx - x0, dy = ly - y0;
    const regrow = (src) => {
      const c = Utils.createCanvas(x1 - x0, y1 - y0);
      c.getContext("2d").drawImage(src, dx, dy);
      return c;
    };
    this._setLayerCanvas(layer, regrow(layer.canvas), x0, y0);
    return { dx, dy, canvases: extras.map(regrow) };
  },

  cropTo(rect) {
    if (!this.doc) return;
    const r = Utils.intersectRect(Utils.roundRect(rect), { x: 0, y: 0, w: this.doc.width, h: this.doc.height });
    if (!r || r.w < 1 || r.h < 1) return;
    History.record("Crop");
    for (const layer of this.doc.layers) { layer.x -= r.x; layer.y -= r.y; }
    this.doc.width = r.w;
    this.doc.height = r.h;
    this.selection = null;
    this.fitView();
    UI.refreshAll();
  },

  resizeImage(nw, nh) {
    if (!this.doc) return;
    History.record("Image size");
    const sx = nw / this.doc.width, sy = nh / this.doc.height;
    for (const layer of this.doc.layers) {
      const c = Utils.createCanvas(Math.max(1, Math.round(layer.canvas.width * sx)), Math.max(1, Math.round(layer.canvas.height * sy)));
      const ctx = c.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(layer.canvas, 0, 0, c.width, c.height);
      this._setLayerCanvas(layer, c, layer.x * sx, layer.y * sy);
    }
    this.doc.width = nw;
    this.doc.height = nh;
    this.selection = null;
    this.fitView();
    UI.refreshAll();
  },

  resizeCanvas(nw, nh) {
    if (!this.doc) return;
    History.record("Canvas size");
    const dx = Math.round((nw - this.doc.width) / 2);
    const dy = Math.round((nh - this.doc.height) / 2);
    for (const layer of this.doc.layers) { layer.x += dx; layer.y += dy; }
    this.doc.width = nw;
    this.doc.height = nh;
    this.selection = null;
    this.fitView();
    UI.refreshAll();
  },

  rotate(deg) {
    if (!this.doc) return;
    History.record("Rotate");
    const w = this.doc.width, h = this.doc.height;
    const swap = deg === 90 || deg === -90;
    for (const layer of this.doc.layers) {
      const cw = layer.canvas.width, ch = layer.canvas.height;
      const c = Utils.createCanvas(swap ? ch : cw, swap ? cw : ch);
      const ctx = c.getContext("2d");
      let x, y;
      if (deg === 90) {        // (px, py) -> (h - py, px)
        ctx.translate(ch, 0); x = h - (layer.y + ch); y = layer.x;
      } else if (deg === -90) { // (px, py) -> (py, w - px)
        ctx.translate(0, cw); x = layer.y; y = w - (layer.x + cw);
      } else {                 // 180: (px, py) -> (w - px, h - py)
        ctx.translate(cw, ch); x = w - (layer.x + cw); y = h - (layer.y + ch);
      }
      ctx.rotate(deg * Math.PI / 180);
      ctx.drawImage(layer.canvas, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0); // the context persists on the layer
      this._setLayerCanvas(layer, c, x, y);
    }
    if (swap) { this.doc.width = h; this.doc.height = w; }
    this.selection = null;
    this.fitView();
    UI.refreshAll();
  },

  flip(axis) {
    if (!this.doc) return;
    History.record("Flip");
    const w = this.doc.width, h = this.doc.height;
    for (const layer of this.doc.layers) {
      const cw = layer.canvas.width, ch = layer.canvas.height;
      const c = Utils.createCanvas(cw, ch);
      const ctx = c.getContext("2d");
      if (axis === "h") { ctx.translate(cw, 0); ctx.scale(-1, 1); }
      else { ctx.translate(0, ch); ctx.scale(1, -1); }
      ctx.drawImage(layer.canvas, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      this._setLayerCanvas(layer, c, axis === "h" ? w - (layer.x + cw) : layer.x, axis === "v" ? h - (layer.y + ch) : layer.y);
    }
    this.selection = null;
    this.render();
    UI.refreshAll();
  },

  // ---- view / coordinates --------------------------------------------------------

  fitView() {
    if (!this.doc) return;
    const cw = this.canvas.width, ch = this.canvas.height;
    const zoom = Math.min(1, (cw * 0.92) / this.doc.width, (ch * 0.92) / this.doc.height);
    this.view.zoom = zoom;
    this.view.panX = (cw - this.doc.width * zoom) / 2;
    this.view.panY = (ch - this.doc.height * zoom) / 2;
    this.render();
    UI.updateStatus();
  },

  // Zoom so the document covers the whole view.
  fillView() {
    if (!this.doc) return;
    const cw = this.canvas.width, ch = this.canvas.height;
    const zoom = Utils.clamp(Math.max(cw / this.doc.width, ch / this.doc.height), 0.02, 32);
    this.view.zoom = zoom;
    this.view.panX = (cw - this.doc.width * zoom) / 2;
    this.view.panY = (ch - this.doc.height * zoom) / 2;
    this.render();
    UI.updateStatus();
  },

  setZoom(zoom, centerScreenX, centerScreenY) {
    zoom = Utils.clamp(zoom, 0.02, 32);
    const cx = centerScreenX !== undefined ? centerScreenX : this.canvas.width / 2;
    const cy = centerScreenY !== undefined ? centerScreenY : this.canvas.height / 2;
    const factor = zoom / this.view.zoom;
    this.view.panX = cx - (cx - this.view.panX) * factor;
    this.view.panY = cy - (cy - this.view.panY) * factor;
    this.view.zoom = zoom;
    this.render();
    UI.updateStatus();
  },

  // Client (CSS) coords -> canvas-pixel screen coords.
  clientToScreen(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (clientX - r.left) * this.dpr, y: (clientY - r.top) * this.dpr };
  },

  screenToDoc(sx, sy) {
    return {
      x: (sx - this.view.panX) / this.view.zoom,
      y: (sy - this.view.panY) / this.view.zoom,
    };
  },

  docToScreen(dx, dy) {
    return {
      x: dx * this.view.zoom + this.view.panX,
      y: dy * this.view.zoom + this.view.panY,
    };
  },

  docToScreenRect(r) {
    const p = this.docToScreen(r.x, r.y);
    return { x: p.x, y: p.y, w: r.w * this.view.zoom, h: r.h * this.view.zoom };
  },

  // ---- rendering ------------------------------------------------------------------

  render() {
    const ctx = this.ctx, canvas = this.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#17171c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!this.doc) return;

    const v = this.view;
    const sx = v.panX, sy = v.panY;
    const sw = this.doc.width * v.zoom, sh = this.doc.height * v.zoom;

    // transparency checkerboard behind the document (constant checker size)
    ctx.fillStyle = this.checker;
    ctx.fillRect(sx, sy, sw, sh);

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();
    ctx.imageSmoothingEnabled = v.zoom < 1;
    ctx.setTransform(v.zoom, 0, 0, v.zoom, v.panX, v.panY);
    for (const layer of this.doc.layers) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = layer.blend;
      ctx.drawImage(FilterPanel.canvasFor(layer) || layer.canvas, layer.x, layer.y);
      if (Transform.active && Transform.active.layer === layer) Transform.drawContent(ctx);
    }
    ctx.restore();

    // document border
    ctx.strokeStyle = "#4a4a55";
    ctx.lineWidth = 1;
    ctx.strokeRect(sx - 0.5, sy - 0.5, sw + 1, sh + 1);

    this.drawOverlays();
  },

  drawOverlays() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.selection) this.drawMarquee(this.selection);
    if (typeof Tools !== "undefined" && Tools.drawOverlay) Tools.drawOverlay(ctx);
  },

  drawMarquee(rectDoc) {
    const ctx = this.ctx;
    const r = this.docToScreenRect(rectDoc);
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(0,0,0,.8)";
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "#fff";
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
    ctx.setLineDash([]);
  },
};
