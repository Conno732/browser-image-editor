"use strict";

const Editor = {
  doc: null,                 // { width, height, layers: [bottom..top], active }
  view: { zoom: 1, panX: 0, panY: 0 },
  selection: null,           // { x, y, w, h } in document coords, plus `poly` (lasso/ellipse outline) or `rects`+`edges` (wand, see wand.js)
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
    const canvas = Utils.layerCanvas(w, h);
    return {
      id: Utils.uid(),
      name,
      canvas,
      ctx: canvas.getContext("2d"),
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
      canvas: Utils.layerClone(src.canvas),
    };
    copy.ctx = copy.canvas.getContext("2d");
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
    const cctx = c.getContext("2d");
    this.clipToSelection(cctx, s.x, s.y);
    cctx.drawImage(layer.canvas, layer.x - s.x, layer.y - s.y);
    const png = new Promise(res => c.toBlob(res, "image/png"));
    if (!navigator.clipboard || !window.ClipboardItem) {
      UI.setHint("Clipboard isn't available here. Open the app through the local server.");
      return;
    }
    navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).then(() => {
      if (cut) {
        History.record("Cut");
        layer.ctx.save();
        this.clipToSelection(layer.ctx, layer.x, layer.y);
        layer.ctx.clearRect(s.x - layer.x, s.y - layer.y, s.w, s.h);
        layer.ctx.restore();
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
    const prev = this.selection;
    this.selection = { x: 0, y: 0, w: this.doc.width, h: this.doc.height };
    this.commitSelection(prev, "Select all");
    this.render();
  },

  deselect() {
    const prev = this.selection;
    this.selection = null;
    this.commitSelection(prev, "Deselect");
    this.render();
  },

  // Make a finished selection change (prev -> the current selection) one
  // step in the history, so undo brings the old selection back.
  commitSelection(prev, label) {
    const cur = this.selection;
    if (!this.doc || this.sameSelection(prev, cur)) return;
    this.selection = prev; // the step records the state before the change
    History.record(label || (cur ? "Select" : "Deselect"), true);
    this.selection = cur;
  },

  // Is any of the selection inside the visible part of the view?
  selectionOnScreen() {
    const s = this.selection;
    if (!s) return false;
    const r = this.docToScreenRect(s);
    return r.x < this.canvas.width && r.y < this.canvas.height && r.x + r.w > 0 && r.y + r.h > 0;
  },

  // Anything other than a plain rectangle?
  selectionShaped() {
    const s = this.selection;
    return !!s && !!(s.poly || s.rects);
  },

  sameSelection(a, b) {
    if (!a || !b) return !a && !b;
    return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.poly === b.poly && a.rects === b.rects;
  },

  deleteSelectionContents() {
    const layer = this.activeLayer();
    if (!layer || !this.selection) return;
    History.record("Delete selection");
    const s = Utils.roundRect(this.selection);
    layer.ctx.save();
    this.clipToSelection(layer.ctx, layer.x, layer.y);
    layer.ctx.clearRect(s.x - layer.x, s.y - layer.y, s.w, s.h);
    layer.ctx.restore();
    this.render();
    UI.refreshLayers();
  },

  // Trace the selection's outline (its box, or the lasso/ellipse `poly`) into
  // ctx's path, shifted by (-ox, -oy): pass a layer's position for layer space.
  selectionPath(ctx, ox = 0, oy = 0, s = this.selection) {
    ctx.beginPath();
    if (s.rects) {
      const r = s.rects;
      for (let i = 0; i < r.length; i += 4) ctx.rect(r[i] - ox, r[i + 1] - oy, r[i + 2], r[i + 3]);
    } else if (s.poly) {
      s.poly.forEach((p, i) => i ? ctx.lineTo(p.x - ox, p.y - oy) : ctx.moveTo(p.x - ox, p.y - oy));
      ctx.closePath();
    } else {
      const r = Utils.roundRect(s);
      ctx.rect(r.x - ox, r.y - oy, r.w, r.h);
    }
  },

  clipToSelection(ctx, ox = 0, oy = 0) {
    if (!this.selection) return;
    this.selectionPath(ctx, ox, oy);
    ctx.clip();
  },

  // Edits that work on the selection's box (filters, fills) keep their result
  // only inside a lasso/ellipse outline: `before` is put back outside it.
  // canvas and before are the same size; (ox, oy) is their doc position.
  keepInsideSelection(canvas, before, ox, oy) {
    if (!this.selectionShaped()) return;
    const w = canvas.width, h = canvas.height;
    const inside = Utils.createCanvas(w, h), ictx = inside.getContext("2d");
    ictx.drawImage(canvas, 0, 0);
    ictx.globalCompositeOperation = "destination-in";
    this.selectionPath(ictx, ox, oy);
    ictx.fill();
    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.fillStyle = "#000";
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(before, 0, 0);
    ctx.globalCompositeOperation = "destination-out";
    this.selectionPath(ctx, ox, oy);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(inside, 0, 0);
    ctx.restore();
  },

  // Run edit() on the layer, confined to a shaped selection; returns its result.
  editInSelection(layer, edit) {
    const shaped = this.selectionShaped();
    const before = shaped ? Utils.cloneCanvas(layer.canvas) : null;
    const result = edit();
    if (shaped && layer.canvas.width === before.width && layer.canvas.height === before.height) {
      this.keepInsideSelection(layer.canvas, before, layer.x, layer.y);
    }
    return result;
  },

  // How selected each pixel of the layer is (0..255), or null with no selection.
  selectionMask(layer) {
    if (!this.selection) return null;
    const w = layer.canvas.width, h = layer.canvas.height;
    const c = Utils.createCanvas(w, h), ctx = c.getContext("2d", { willReadFrequently: true });
    this.selectionPath(ctx, layer.x, layer.y);
    ctx.fill();
    const d = ctx.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
    return m;
  },

  // ---- document transforms ------------------------------------------------------
  // Layers keep everything, including what hangs outside the document; these
  // transform each layer whole and the document edge only decides what shows.

  // Swap a layer's bitmap for a new one at doc position (x, y).
  _setLayerCanvas(layer, c, x, y) {
    layer.canvas = c;
    layer.ctx = c.getContext("2d"); // c should come from Utils.layerCanvas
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
      const c = Utils.layerCanvas(x1 - x0, y1 - y0);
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
      const c = Utils.layerCanvas(Math.max(1, Math.round(layer.canvas.width * sx)), Math.max(1, Math.round(layer.canvas.height * sy)));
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
      const c = Utils.layerCanvas(swap ? ch : cw, swap ? cw : ch);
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
      const c = Utils.layerCanvas(cw, ch);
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
    this.view.panX = Math.round((cw - this.doc.width * zoom) / 2);
    this.view.panY = Math.round((ch - this.doc.height * zoom) / 2);
    this.render();
    UI.updateStatus();
  },

  // Zoom so the document covers the whole view.
  fillView() {
    if (!this.doc) return;
    const cw = this.canvas.width, ch = this.canvas.height;
    const zoom = Utils.clamp(Math.max(cw / this.doc.width, ch / this.doc.height), 0.02, 32);
    this.view.zoom = zoom;
    this.view.panX = Math.round((cw - this.doc.width * zoom) / 2);
    this.view.panY = Math.round((ch - this.doc.height * zoom) / 2);
    this.render();
    UI.updateStatus();
  },

  setZoom(zoom, centerScreenX, centerScreenY) {
    zoom = Utils.clamp(zoom, 0.02, 32);
    const cx = centerScreenX !== undefined ? centerScreenX : this.canvas.width / 2;
    const cy = centerScreenY !== undefined ? centerScreenY : this.canvas.height / 2;
    const factor = zoom / this.view.zoom;
    // whole screen pixels, so the picture doesn't shimmer between steps
    this.view.panX = Math.round(cx - (cx - this.view.panX) * factor);
    this.view.panY = Math.round(cy - (cy - this.view.panY) * factor);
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
    ctx.imageSmoothingQuality = "medium"; // mipmapped: no sparkle when zoomed out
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

    // keep the frame without overlays, so the cursor can move without
    // redrawing every layer (renderOverlays)
    let base = this._base;
    if (!base || base.width !== canvas.width || base.height !== canvas.height) {
      base = this._base = Utils.createCanvas(canvas.width, canvas.height);
    }
    const bctx = base.getContext("2d");
    bctx.globalCompositeOperation = "copy";
    bctx.drawImage(canvas, 0, 0);
    this._baseOk = true;

    this.drawOverlays();
  },

  // Redraw only the overlays (brush cursor, marquee) over the last frame, at
  // most once per animation frame. Falls back to a full render if needed.
  renderOverlays() {
    if (this._overlayRaf) return;
    this._overlayRaf = requestAnimationFrame(() => {
      this._overlayRaf = 0;
      const base = this._base, canvas = this.canvas;
      if (!this.doc || !this._baseOk || !base || base.width !== canvas.width || base.height !== canvas.height) {
        this.render();
        return;
      }
      const ctx = this.ctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(base, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      this.drawOverlays();
    });
  },

  drawOverlays() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.selection) this.drawMarquee(this.selection);
    // adding to / subtracting from a selection: keep the old one in sight
    const g = typeof Tools !== "undefined" ? Tools.state : null;
    if (g && g.prev && g.mode && g.mode !== "new" && g.prev !== this.selection) this.drawMarquee(g.prev);
    if (typeof Tools !== "undefined" && Tools.drawOverlay) Tools.drawOverlay(ctx);
  },

  drawMarquee(sel) {
    const ctx = this.ctx;
    ctx.beginPath();
    if (sel.edges) {
      const e = sel.edges, z = this.view.zoom, px = this.view.panX + 0.5, py = this.view.panY + 0.5;
      const cw = this.canvas.width, ch = this.canvas.height;
      for (let i = 0; i < e.length; i += 4) {
        const x1 = e[i] * z + px, y1 = e[i + 1] * z + py, x2 = e[i + 2] * z + px, y2 = e[i + 3] * z + py;
        if (x2 < 0 || y2 < 0 || x1 > cw || y1 > ch) continue; // out of view
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
    } else if (sel.poly) {
      sel.poly.forEach((p, i) => {
        const s = this.docToScreen(p.x, p.y);
        if (i) ctx.lineTo(s.x + 0.5, s.y + 0.5); else ctx.moveTo(s.x + 0.5, s.y + 0.5);
      });
      ctx.closePath();
    } else {
      const r = this.docToScreenRect(sel);
      ctx.rect(r.x + 0.5, r.y + 0.5, r.w, r.h);
    }
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(0,0,0,.8)";
    ctx.stroke();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.setLineDash([]);
  },
};
