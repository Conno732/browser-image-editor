"use strict";

// A brush that strokes onto a copy of the layer with a blend mode, then
// keeps the layer's original alpha. paint() calls Tools._blendStroke.
function blendBrush(label, hint, paint) {
  return {
    hint,
    down(p) {
      if (!Tools._startStroke(p, label)) return;
      Tools._room(Tools.state.points, Tools.opts.size);
      paint();
    },
    move(p) {
      const s = Tools.state;
      if (!s.painting) return;
      let cur = Tools._local(p, s.layer);
      if (Tools._room([cur], Tools.opts.size)) cur = Tools._local(p, s.layer);
      s.points.push(cur);
      paint();
    },
    up() {
      if (Tools.state.painting) UI.refreshLayers();
      Tools.state = {};
    },
  };
}

const Tools = {
  current: "brush",
  color: "#e04f4f",
  opts: {
    size: 24,
    opacity: 100,
    softness: 0,          // round tip only
    tip: "round",         // see Brushes.TIPS
    flow: 100,            // alpha of each dab; overlapping dabs build up
    spacing: 10,          // dab spacing, % of size
    pressure: "size",     // pen pressure drives: off | size | flow | both
    depth: 0,             // paint depth: lit edge + cast shadow per stroke (0..100)
    brushBlend: "normal", // normal | multiply (marker) | screen (light)
    jitter: 0,            // per-stroke color variation (0..100)
    tipAngle: 45,         // square / thin rectangle angle, degrees
    followStroke: false,  // ...or turn with the stroke direction
    tolerance: 30,
    shape: "rectangle",   // see Tools.SHAPES
    corner: 20,           // rounded rectangle radius, % of the short side
    points: 5,            // star points / polygon sides
    shapeMode: "fill",    // fill | outline
    strokeWidth: 4,
    strength: 60,         // smudge / blur
    exposure: 30,         // dodge / burn
    dodgeMode: "dodge",   // dodge | burn
    range: "midtones",    // dodge/burn: shadows | midtones | highlights
    blurMode: "blur",     // blur | sharpen
    spongeMode: "saturation", // saturation | vibrance | temperature
    spongeDir: "decrease",    // increase | decrease
    fingerPaint: false,   // smudge starts with the brush color
    liquifyMode: "push",  // see Liquify.MODES
    lassoMode: "free",    // lasso: free | polygon
    selectShape: "rect",  // marquee: rect | ellipse
    wandContiguous: true, // wand: only pixels connected to the click
    wandAll: false,       // wand: look at all layers, not just the active one
    replaceMode: "auto",  // auto | hue | saturation | brightness | fill
    hardTip: true,
  },
  brushLike: ["brush", "eraser", "clone", "smudge", "blur", "dodge", "sponge", "colorReplace", "liquify"],
  cloneSource: null,      // doc coords
  cropRect: null,         // doc coords, pending crop
  state: {},              // per-gesture scratch

  set(name) {
    if (!this.defs[name]) return;
    if (name === "transform" && !Transform.active) { Transform.begin(); return; }
    if (this.current === "transform" && name !== "transform") Transform.finish(true);
    if (this.current === "crop" && name !== "crop") this.cropRect = null;
    this.finishStroke();
    this.current = name;
    this.state = {};
    UI.renderToolOptions();
    UI.updateToolbar();
    UI.setHint(this.defs[name].hint || "");
    Editor.render();
  },

  down(p, e) {
    const def = this.defs[this.current];
    if (def && def.down) def.down(p, e);
  },
  move(p, e) {
    const def = this.defs[this.current];
    if (def && def.move) def.move(p, e);
  },
  up(p, e) {
    const def = this.defs[this.current];
    this.finishStroke();
    if (def && def.up) def.up(p, e);
  },

  cursorFor() {
    const map = {
      move: "move", hand: "grab", text: "text",
      brush: "none", eraser: "none", clone: "none",
      smudge: "none", blur: "none", dodge: "none", sponge: "none", colorReplace: "none", liquify: "none",
      zoom: "zoom-in", transform: "default",
      eyedropper: "crosshair", fill: "crosshair",
      select: "crosshair", lasso: "crosshair", wand: "crosshair", crop: "crosshair", shape: "crosshair",
    };
    return map[this.current] || "default";
  },

  // ---- shared paint helpers ------------------------------------------------

  _local(p, layer) {
    return { x: p.x - layer.x, y: p.y - layer.y };
  },

  _clipSelection(ctx, layer) {
    Editor.clipToSelection(ctx, layer.x, layer.y);
  },

  // ---- shapes -------------------------------------------------------------------

  SHAPES: [
    ["rectangle", "Rectangle"], ["rounded", "Rounded rectangle"], ["ellipse", "Ellipse"],
    ["triangle", "Triangle"], ["right-triangle", "Right triangle"], ["polygon", "Polygon"],
    ["star", "Star"], ["heart", "Heart"], ["arrow", "Arrow"], ["bubble", "Speech bubble"],
    ["line", "Line"],
  ],

  // Trace a shape into the current path, fitted to the box from o to cur
  // (the line goes from o to cur).
  shapePath(ctx, kind, o, cur) {
    if (kind === "line") {
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(cur.x, cur.y);
      return;
    }
    const r = Utils.normalizeRect(o.x, o.y, cur.x, cur.y);
    const { x, y, w, h } = r;
    const cx = x + w / 2, cy = y + h / 2;
    const poly = (pts) => pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
    if (kind === "rectangle") {
      ctx.rect(x, y, w, h);
    } else if (kind === "rounded") {
      ctx.roundRect(x, y, w, h, Math.min(w, h) / 2 * Math.min(100, this.opts.corner) / 100);
    } else if (kind === "ellipse") {
      ctx.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2);
    } else if (kind === "triangle") {
      poly([[cx, y], [x + w, y + h], [x, y + h]]);
    } else if (kind === "right-triangle") {
      poly([[x, y], [x + w, y + h], [x, y + h]]);
    } else if (kind === "polygon" || kind === "star") {
      const n = Math.max(3, Math.min(24, this.opts.points | 0));
      const pts = [];
      const steps = kind === "star" ? n * 2 : n;
      for (let i = 0; i < steps; i++) {
        const a = -Math.PI / 2 + i * Math.PI * 2 / steps;
        const k = kind === "star" && i % 2 ? 0.45 : 1;
        pts.push([cx + Math.cos(a) * w / 2 * k, cy + Math.sin(a) * h / 2 * k]);
      }
      poly(pts);
    } else if (kind === "heart") {
      ctx.moveTo(cx, y + h * 0.25);
      ctx.bezierCurveTo(cx, y, x, y, x, y + h * 0.3);
      ctx.bezierCurveTo(x, y + h * 0.55, cx, y + h * 0.75, cx, y + h);
      ctx.bezierCurveTo(cx, y + h * 0.75, x + w, y + h * 0.55, x + w, y + h * 0.3);
      ctx.bezierCurveTo(x + w, y, cx, y, cx, y + h * 0.25);
    } else if (kind === "arrow") {
      // points the way it was dragged (left or right)
      const right = cur.x >= o.x;
      const head = Math.min(w * 0.45, h);
      const t = h * 0.3;
      const pts = [[0, cy - t], [w - head, cy - t], [w - head, y], [w, cy], [w - head, y + h], [w - head, cy + t], [0, cy + t]];
      poly(pts.map(([px, py]) => [right ? x + px : x + w - px, py]));
    } else if (kind === "bubble") {
      const bh = h * 0.78, rad = Math.min(w, bh) * 0.25;
      ctx.moveTo(x + rad, y);
      ctx.arcTo(x + w, y, x + w, y + bh, rad);
      ctx.arcTo(x + w, y + bh, x, y + bh, rad);
      ctx.lineTo(x + w * 0.38, y + bh);
      ctx.lineTo(x + w * 0.2, y + h);
      ctx.lineTo(x + w * 0.24, y + bh);
      ctx.arcTo(x, y + bh, x, y, rad);
      ctx.arcTo(x, y, x + w, y, rad);
    }
    ctx.closePath();
  },

  // ---- stamp brush (brush and eraser) ------------------------------------------
  // Dabs of the tip are stamped into a stroke buffer at the flow alpha, so
  // they build up where they overlap; the buffer is composited over the
  // layer's snapshot at the stroke opacity (the most one stroke can lay down).

  _pressure(e) {
    return e && e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 1;
  },

  // effect(src) -> processed copy of the layer: the stroke then reveals that
  // copy instead of painting color (blur, sharpen, dodge/burn, sponge).
  _beginBrush(p, e, erase, effect, label) {
    if (!this._startStroke(p, label || (erase ? "Eraser" : "Brush"), true)) return;
    const s = this.state;
    s.erase = erase;
    const w = s.layer.canvas.width, h = s.layer.canvas.height;
    if (effect) {
      // effects work on pixels in software; hand the result to a layer-kind
      // canvas once, or every composite would upload all of it again
      s.effect = Utils.layerClone(effect(s.snapshot));
      s.temp = this._scratch("temp", w, h);
    }
    s.buffer = this._scratch("buffer", w, h);
    s.bctx = s.buffer.getContext("2d");
    s.last = s.points[0];
    s.carry = 0;
    s.rand = Brushes.rng((Math.random() * 1e9) | 0);
    s.angle = 0;
    s.tip = this.opts.tip;
    s.color = erase || effect ? "#000000" : this._jitterColor(this.color, this.opts.jitter, s.rand);
    if (!erase && !effect && this.opts.depth > 0) s.temp = this._scratch("temp", w, h);
    this._room([s.last], this.opts.size);
    this._dab(s.last, this._pressure(e));
    this._compositeBrush();
  },

  // Grow the stroke's dirty box (layer space) to cover r = [x0, y0, x1, y1],
  // and its total box, which becomes the undo step's area.
  _markDirty(x0, y0, x1, y1) {
    const s = this.state;
    const grow = (d) => { d[0] = Math.min(d[0], x0); d[1] = Math.min(d[1], y0); d[2] = Math.max(d[2], x1); d[3] = Math.max(d[3], y1); };
    if (!s.dirty) s.dirty = [x0, y0, x1, y1]; else grow(s.dirty);
    if (!s.bounds) s.bounds = [x0, y0, x1, y1]; else grow(s.bounds);
  },

  // How far paint depth reaches past the stroke itself.
  _depthPad() {
    const s = this.state;
    if (!s.buffer || s.erase || s.effect || this.opts.depth <= 0) return 0;
    return Math.ceil(Math.max(1, Math.min(8, this.opts.size * 0.06)) * 1.5) + 1;
  },

  // End a stroke: draw what's still waiting, then add its undo step.
  // Runs on pointer up, and when a tool switch or undo cuts a stroke short.
  // Tools that paint straight onto the layer (clone, smudge) mark what they
  // touch with _markDirty too, so their step covers just that.
  finishStroke() {
    const s = this.state;
    if (!s.painting) return;
    if (s.buffer && s.dirty) this._compositeBrush();
    if (s.patchLabel && !s.patched) {
      s.patched = true;
      const b = s.bounds, pad = this._depthPad() + 1;
      if (b) History.pushPatch(s.patchLabel, s.layer, { x: b[0] - pad, y: b[1] - pad, w: b[2] - b[0] + pad * 2, h: b[3] - b[1] + pad * 2 }, s.snapshot);
    }
  },

  // Composite at most once per frame; Tools.up flushes what's left.
  _scheduleComposite() {
    const s = this.state;
    if (s.raf) return;
    s.raf = requestAnimationFrame(() => {
      s.raf = 0;
      if (this.state === s && s.painting && s.buffer) this._compositeBrush();
    });
  },

  // Shift a color's hue, saturation and lightness a little (once per stroke).
  _jitterColor(hex, amount, rand) {
    if (!amount) return hex;
    const n = parseInt(hex.slice(1), 16);
    let [h, sat, l] = Utils.rgbToHsl(n >> 16 & 255, n >> 8 & 255, n & 255);
    const k = amount / 100;
    h = (h + (rand() - 0.5) * 60 * k + 360) % 360;
    sat = Utils.clamp(sat + (rand() - 0.5) * 0.4 * k, 0, 1);
    l = Utils.clamp(l + (rand() - 0.5) * 0.35 * k, 0, 1);
    const [r, g, b] = Utils.hslToRgb(h, sat, l);
    return Utils.rgbToHex(r, g, b);
  },

  _brushTo(p, e) {
    const s = this.state;
    if (!s.painting || !s.buffer) return;
    let cur = this._local(p, s.layer);
    if (this._room([s.last, cur], this.opts.size)) cur = this._local(p, s.layer);
    const dx = cur.x - s.last.x, dy = cur.y - s.last.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.01) return;
    if (dist > 0.5) s.angle = Math.atan2(dy, dx);
    const pressure = this._pressure(e);
    const usesSize = this.opts.pressure === "size" || this.opts.pressure === "both";
    const size = Math.max(1, this.opts.size * (usesSize ? pressure : 1));
    const step = Math.max(0.5, size * this.opts.spacing / 100);
    let t = step - s.carry;
    while (t <= dist) {
      this._dab({ x: s.last.x + dx * t / dist, y: s.last.y + dy * t / dist }, pressure);
      t += step;
    }
    s.carry = dist - (t - step);
    s.last = cur;
    this._scheduleComposite();
  },

  _dab(pt, pressure) {
    const s = this.state, o = this.opts;
    const usesSize = o.pressure === "size" || o.pressure === "both";
    const usesFlow = o.pressure === "flow" || o.pressure === "both";
    const size = Math.max(1, o.size * (usesSize ? pressure : 1));
    const color = s.color;
    const tip = Brushes.tinted(s.tip, Math.floor(s.rand() * Brushes.variants(s.tip)), o.softness, color);
    const mode = Brushes.ROTATE[s.tip];
    const fixed = o.tipAngle * Math.PI / 180;
    const angle = mode === "random" ? s.rand() * Math.PI * 2
      : mode === "direction" ? s.angle + (s.rand() - 0.5) * 0.25
      : mode === "fixed" ? (o.followStroke ? s.angle + fixed : fixed) : 0;
    const ctx = s.bctx;
    const r = (angle ? size * 0.71 : size / 2) + 2; // a rotated tip reaches its corners
    this._markDirty(pt.x - r, pt.y - r, pt.x + r, pt.y + r);
    ctx.globalAlpha = Math.max(0.01, o.flow / 100 * (usesFlow ? pressure : 1));
    if (angle) {
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(angle);
      ctx.drawImage(tip, -size / 2, -size / 2, size, size);
      ctx.restore();
    } else {
      ctx.drawImage(tip, pt.x - size / 2, pt.y - size / 2, size, size);
    }
  },

  // Redraw the part of the layer the stroke changed since the last composite:
  // snapshot, then the stroke buffer over it. Only that box is touched, so a
  // stroke costs the same on a large image as on a small one.
  _compositeBrush() {
    const s = this.state, layer = s.layer, ctx = layer.ctx;
    if (s.raf) { cancelAnimationFrame(s.raf); s.raf = 0; }
    if (!s.dirty) return;
    const W = layer.canvas.width, H = layer.canvas.height;
    const depth = !s.erase && !s.effect && this.opts.depth > 0;
    // paint depth reads the buffer shifted by up to 1.5 * d, so reach that far
    const pad = this._depthPad();
    const x = Math.max(0, Math.floor(s.dirty[0]) - pad), y = Math.max(0, Math.floor(s.dirty[1]) - pad);
    const w = Math.min(W, Math.ceil(s.dirty[2]) + pad) - x, h = Math.min(H, Math.ceil(s.dirty[3]) + pad) - y;
    s.dirty = null;
    if (w <= 0 || h <= 0) { Editor.render(); return; }
    const box = (c) => { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); };

    let src = s.buffer;
    if (s.effect) {
      // the processed layer, cut down to where the stroke has painted
      const t = s.temp.getContext("2d");
      box(t);
      t.globalCompositeOperation = "copy";
      t.drawImage(s.effect, x, y, w, h, x, y, w, h);
      t.globalCompositeOperation = "destination-in";
      t.drawImage(s.buffer, x, y, w, h, x, y, w, h);
      t.restore();
      src = s.temp;
    }
    box(ctx);
    ctx.clearRect(x, y, w, h);
    ctx.drawImage(s.snapshot, x, y, w, h, x, y, w, h);
    this._clipSelection(ctx, layer);
    ctx.globalAlpha = s.effect ? 1 : this.opts.opacity / 100;
    if (s.erase) ctx.globalCompositeOperation = "destination-out";
    else if (!s.effect && this.opts.brushBlend !== "normal") ctx.globalCompositeOperation = this.opts.brushBlend;
    ctx.drawImage(src, x, y, w, h, x, y, w, h);
    if (depth) {
      const t = s.temp.getContext("2d");
      box(t);
      this._paintDepth(ctx);
      t.restore();
    }
    ctx.restore();
    Editor.render();
  },

  // Make the stroke read as a layer of paint: light catches its top-left
  // edge, its bottom-right edge is shaded, and it casts a small shadow on
  // whatever is already there. Overlapping strokes then stack visibly.
  _paintDepth(ctx) {
    const s = this.state, o = this.opts, t = s.temp.getContext("2d");
    const k = o.depth / 100;
    const d = Math.max(1, Math.min(8, o.size * 0.06));
    const rim = (dx, dy, color, alpha, op) => {
      // the part of the stroke that the stroke shifted by (dx, dy) doesn't cover
      t.globalCompositeOperation = "copy";
      t.drawImage(s.buffer, 0, 0);
      t.globalCompositeOperation = "destination-out";
      t.drawImage(s.buffer, dx, dy);
      t.globalCompositeOperation = "source-in";
      t.fillStyle = color;
      t.fillRect(0, 0, s.temp.width, s.temp.height);
      ctx.globalCompositeOperation = op;
      ctx.globalAlpha = alpha;
      ctx.drawImage(s.temp, 0, 0);
    };
    rim(d, d, "#ffffff", 0.45 * k, "source-atop");   // lit top-left edge
    rim(-d, -d, "#000000", 0.35 * k, "source-atop"); // shaded bottom-right edge
    // cast shadow: the stroke moved down-right, minus the stroke itself
    t.globalCompositeOperation = "copy";
    t.drawImage(s.buffer, d * 1.5, d * 1.5);
    t.globalCompositeOperation = "destination-out";
    t.drawImage(s.buffer, 0, 0);
    t.globalCompositeOperation = "source-in";
    t.fillStyle = "#000000";
    t.fillRect(0, 0, s.temp.width, s.temp.height);
    ctx.globalCompositeOperation = "source-atop"; // only onto paint that's already there
    ctx.globalAlpha = 0.4 * k;
    ctx.drawImage(s.temp, 0, 0);
  },

  // Make sure the layer has room around these points (layer space), growing
  // it and the stroke's scratch canvases when a stroke reaches past its edge;
  // stored stroke points shift to match. Returns true if the layer grew, in
  // which case positions computed before the call are stale.
  _room(pts, pad) {
    const s = this.state, layer = s.layer;
    if (!layer || !pts.length) return false;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of pts) {
      x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y);
    }
    pad = Math.ceil(pad) + 2;
    const names = ["snapshot", "buffer", "temp", "effect"].filter(n => s[n]);
    const g = Editor.growLayer(layer, { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 },
      names.map(n => s[n]));
    if (!g) return false;
    names.forEach((n, i) => { s[n] = g.canvases[i]; });
    if (s.buffer) {
      s.bctx = s.buffer.getContext("2d");
      s.dirty = [0, 0, s.buffer.width, s.buffer.height];
    }
    if (s.bounds) { s.bounds[0] += g.dx; s.bounds[2] += g.dx; s.bounds[1] += g.dy; s.bounds[3] += g.dy; }
    const seen = new Set();
    const shift = (q) => { if (q && !seen.has(q)) { seen.add(q); q.x += g.dx; q.y += g.dy; } };
    (s.points || []).forEach(shift);
    shift(s.last);
    shift(s.origin);
    return true;
  },

  // Full-layer scratch canvases are reused from stroke to stroke: making
  // new ones for a large image costs ~100 ms per stroke in Firefox. Returns
  // the pooled canvas for name, cleared, or holding a copy of src.
  _pool: {},
  _scratch(name, w, h, src) {
    let c = this._pool[name];
    if (!c || c.width !== w || c.height !== h) c = this._pool[name] = Utils.layerCanvas(w, h);
    const ctx = c.getContext("2d");
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    if (src) {
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(src, 0, 0);
    } else {
      ctx.clearRect(0, 0, w, h);
    }
    ctx.restore();
    return c;
  },

  // patch: the stroke's undo step is only the area it covers, added when
  // it ends (finishStroke); otherwise the whole document is recorded now.
  _startStroke(p, label, patch) {
    const layer = Editor.activeLayer();
    if (!layer || !layer.visible) return false;
    if (patch) History.prepare(); else History.record(label);
    this.state = {
      layer,
      snapshot: this._scratch("snapshot", layer.canvas.width, layer.canvas.height, layer.canvas),
      points: [this._local(p, layer)],
      painting: true,
      patchLabel: patch ? label : null,
    };
    return true;
  },

  // Stroke the gesture's points onto a copy of the snapshot with a blend
  // mode, mask the copy back to the snapshot's alpha (blend modes paint onto
  // transparent pixels otherwise), then commit it inside the selection.
  _blendStroke(op, style, alpha, blurPx) {
    const s = this.state, layer = s.layer;
    const temp = Utils.cloneCanvas(s.snapshot);
    const tctx = temp.getContext("2d");
    tctx.save();
    tctx.globalCompositeOperation = op;
    tctx.globalAlpha = alpha;
    if (blurPx > 0) tctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    tctx.strokeStyle = style;
    tctx.lineWidth = this.opts.size;
    tctx.lineCap = "round";
    tctx.lineJoin = "round";
    const pts = s.points;
    tctx.beginPath();
    tctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) tctx.lineTo(pts[0].x + 0.01, pts[0].y);
    else for (let i = 1; i < pts.length; i++) tctx.lineTo(pts[i].x, pts[i].y);
    tctx.stroke();
    tctx.restore();
    tctx.globalCompositeOperation = "destination-in";
    tctx.drawImage(s.snapshot, 0, 0);

    const ctx = layer.ctx;
    ctx.save();
    ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
    ctx.drawImage(s.snapshot, 0, 0);
    this._clipSelection(ctx, layer);
    ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
    ctx.drawImage(temp, 0, 0);
    ctx.restore();
    Editor.render();
  },

  // ---- tool definitions -------------------------------------------------------

  defs: {
    move: {
      hint: "Drag to move the active layer. Arrow keys nudge.",
      down(p) {
        const layer = Editor.activeLayer();
        if (!layer) return;
        History.record("Move layer");
        Tools.state = { layer, startX: layer.x, startY: layer.y, ox: p.x, oy: p.y, moving: true };
      },
      move(p) {
        const s = Tools.state;
        if (!s.moving) return;
        s.layer.x = Math.round(s.startX + p.x - s.ox);
        s.layer.y = Math.round(s.startY + p.y - s.oy);
        Editor.render();
      },
      up() { Tools.state = {}; },
    },

    select: {
      hint: "Drag to select (Shift adds, Alt subtracts). Ctrl+D deselects, Del clears contents.",
      down(p, e) {
        Tools.state = { start: p, selecting: true, prev: Editor.selection, mode: Sel.modeOf(e) };
        Editor.selection = null;
        Editor.render();
      },
      move(p) {
        const s = Tools.state;
        if (!s.selecting) return;
        const r = Utils.normalizeRect(s.start.x, s.start.y, p.x, p.y);
        const box = Utils.intersectRect(r, { x: 0, y: 0, w: Editor.doc.width, h: Editor.doc.height });
        Editor.selection = box && Tools.opts.selectShape === "ellipse" ? { ...box, poly: Lasso.ellipse(r) } : box;
        Editor.render();
      },
      up() {
        const s = Editor.selection;
        if (s && (s.w < 2 || s.h < 2)) Editor.selection = null;
        const g = Tools.state;
        if (g.selecting) {
          const label = Tools.opts.selectShape === "ellipse" ? "Ellipse select" : "Rectangle select";
          if (g.mode === "new") Editor.commitSelection(g.prev, label);
          else if (Editor.selection) Sel.apply(Sel.toMask(Editor.selection), g.mode, label, g.prev);
          else Editor.selection = g.prev; // a plain click while adding/subtracting
        }
        Tools.state = {};
        Editor.render();
      },
    },

    crop: {
      hint: "Drag to frame the crop, then press Enter or Apply.",
      down(p) {
        Tools.state = { start: p, cropping: true };
        Tools.cropRect = null;
        Editor.render();
      },
      move(p) {
        const s = Tools.state;
        if (!s.cropping) return;
        const r = Utils.normalizeRect(s.start.x, s.start.y, p.x, p.y);
        Tools.cropRect = Utils.intersectRect(r, { x: 0, y: 0, w: Editor.doc.width, h: Editor.doc.height });
        Editor.render();
      },
      up() {
        Tools.state = {};
        if (Tools.cropRect && (Tools.cropRect.w < 2 || Tools.cropRect.h < 2)) Tools.cropRect = null;
        UI.renderToolOptions();
        Editor.render();
      },
    },

    brush: {
      hint: "Paint on the active layer. [ and ] change size. Lower Flow to build color up.",
      down(p, e) { Tools._beginBrush(p, e, false); },
      move(p, e) { Tools._brushTo(p, e); },
      up() {
        if (Tools.state.painting) UI.refreshLayers();
        Tools.state = {};
      },
    },

    eraser: {
      hint: "Erase on the active layer.",
      down(p, e) { Tools._beginBrush(p, e, true); },
      move(p, e) { Tools._brushTo(p, e); },
      up() {
        if (Tools.state.painting) UI.refreshLayers();
        Tools.state = {};
      },
    },

    fill: {
      hint: "Click to flood-fill with the current color.",
      down(p) {
        const layer = Editor.activeLayer();
        if (!layer) return;
        const local = Tools._local(p, layer);
        // fill inside the selection, or the visible document (layers can extend past it)
        const s = Editor.selection ? Utils.roundRect(Editor.selection) : { x: 0, y: 0, w: Editor.doc.width, h: Editor.doc.height };
        const clip = Utils.intersectRect({ x: s.x - layer.x, y: s.y - layer.y, w: s.w, h: s.h },
          { x: 0, y: 0, w: layer.canvas.width, h: layer.canvas.height });
        if (!clip) return;
        History.record("Fill");
        const changed = Editor.editInSelection(layer,
          () => Filters.floodFill(layer, local.x, local.y, Tools.color, Tools.opts.tolerance, clip));
        if (!changed) History.undoStack.pop();
        Editor.render();
        UI.refreshLayers();
      },
    },

    eyedropper: {
      hint: "Click to sample a color from the image.",
      down(p) {
        if (!Editor.doc) return;
        const x = Math.floor(p.x), y = Math.floor(p.y);
        if (x < 0 || y < 0 || x >= Editor.doc.width || y >= Editor.doc.height) return;
        const flat = Editor.flattenToCanvas();
        const d = flat.getContext("2d").getImageData(x, y, 1, 1).data;
        if (d[3] === 0) return;
        Colors.set(Utils.rgbToHex(d[0], d[1], d[2]));
      },
    },

    text: {
      hint: "Click where the text should start.",
      down(p) {
        if (!Editor.doc) return;
        UI.openTextDialog(p);
      },
    },

    shape: {
      hint: "Drag to draw a shape on the active layer. Shift keeps it square.",
      down(p) {
        if (!Tools._startStroke(p, "Shape")) return;
        Tools.state.origin = Tools.state.points[0];
      },
      move(p, e) {
        const s = Tools.state;
        if (!s.painting) return;
        const layer = s.layer;
        let cur = Tools._local(p, layer);
        if (e && e.shiftKey && Tools.opts.shape !== "line") {
          const dx = cur.x - s.origin.x, dy = cur.y - s.origin.y;
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          cur = { x: s.origin.x + Math.sign(dx || 1) * m, y: s.origin.y + Math.sign(dy || 1) * m };
        }
        // a heart's curves bulge a little past its box
        if (Tools._room([s.origin, cur], Tools.opts.strokeWidth + Math.abs(cur.x - s.origin.x) * 0.1)) return this.move(p, e);
        const ctx = layer.ctx;
        ctx.save();
        ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
        ctx.drawImage(s.snapshot, 0, 0);
        Tools._clipSelection(ctx, layer);
        ctx.globalAlpha = Tools.opts.opacity / 100;
        ctx.fillStyle = Tools.color;
        ctx.strokeStyle = Tools.color;
        ctx.lineWidth = Tools.opts.strokeWidth;
        const o = s.origin;
        const kind = Tools.opts.shape;
        const outline = Tools.opts.shapeMode === "outline";
        ctx.beginPath();
        Tools.shapePath(ctx, kind, o, cur);
        if (kind === "line" || outline) ctx.stroke();
        else ctx.fill();
        ctx.restore();
        Editor.render();
      },
      up() {
        if (Tools.state.painting) UI.refreshLayers();
        Tools.state = {};
      },
    },

    clone: {
      hint: "Alt+click to set the source, then paint to clone.",
      down(p, e) {
        if (e.altKey) {
          Tools.cloneSource = { x: p.x, y: p.y };
          UI.setHint("Clone source set. Paint to clone.");
          Editor.render();
          return;
        }
        if (!Tools.cloneSource) {
          UI.setHint("Set a clone source first: Alt+click.");
          return;
        }
        if (!Tools._startStroke(p, "Clone", true)) return;
        const s = Tools.state;
        const start = s.points[0];
        const src = Tools._local(Tools.cloneSource, s.layer);
        s.delta = { x: src.x - start.x, y: src.y - start.y };
        s.last = start;
        Tools._room([start], Tools.opts.size);
        Tools.defs.clone._stamp(Tools.state.last);
      },
      move(p) {
        const s = Tools.state;
        if (!s.painting) return;
        let cur = Tools._local(p, s.layer);
        if (Tools._room([s.last, cur], Tools.opts.size)) cur = Tools._local(p, s.layer);
        // interpolate stamps for a continuous stroke
        const dx = cur.x - s.last.x, dy = cur.y - s.last.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const step = Math.max(1, Tools.opts.size / 4);
        for (let t = step; t <= dist; t += step) {
          Tools.defs.clone._stamp({ x: s.last.x + dx * t / dist, y: s.last.y + dy * t / dist });
        }
        Tools.defs.clone._stamp(cur);
        s.last = cur;
        Editor.render();
      },
      _stamp(pt) {
        const s = Tools.state;
        const ctx = s.layer.ctx;
        const r = Tools.opts.size / 2 + 2;
        Tools._markDirty(pt.x - r, pt.y - r, pt.x + r, pt.y + r);
        ctx.save();
        Tools._clipSelection(ctx, s.layer);
        ctx.globalAlpha = Tools.opts.opacity / 100;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Tools.opts.size / 2, 0, Math.PI * 2);
        ctx.clip();
        // the point under the brush shows the snapshot at point + delta
        ctx.drawImage(s.snapshot, -s.delta.x, -s.delta.y);
        ctx.restore();
      },
      up() {
        if (Tools.state.painting) { UI.refreshLayers(); Editor.render(); }
        Tools.state = {};
      },
    },

    // Smudge: carries a soft-edged sample of the pixels under the brush and
    // blends it in along the drag; Strength is how much of the carried color
    // survives each step. Finger painting starts the stroke with brush color.
    smudge: {
      hint: "Drag to smear pixels. Strength is how far color carries. Finger painting starts with the brush color.",
      down(p, e) {
        if (!Tools._startStroke(p, "Smudge", true)) return;
        const s = Tools.state;
        const local = s.last = s.points[0];
        s.carry = 0;
        Tools._room([local], Tools.opts.size);
        Tools.defs.smudge._capture(Tools.state.last, Tools.opts.fingerPaint);
      },
      _size() {
        return Math.max(2, Math.round(Tools.opts.size));
      },
      // Fill the carried stamp from the layer (or brush color), with soft edges.
      _capture(pt, withColor) {
        const s = Tools.state;
        const size = this._size();
        if (!s.stamp || s.stamp.width !== size) {
          s.stamp = Utils.createCanvas(size, size);
          s.scratch = Utils.createCanvas(size, size);
        }
        const sctx = s.stamp.getContext("2d");
        sctx.save();
        sctx.globalCompositeOperation = "copy";
        if (withColor) {
          sctx.fillStyle = Tools.color;
          sctx.fillRect(0, 0, size, size);
        } else {
          sctx.drawImage(s.layer.canvas, pt.x - size / 2, pt.y - size / 2, size, size, 0, 0, size, size);
        }
        sctx.globalCompositeOperation = "destination-in";
        sctx.drawImage(Brushes.mask("round", 0, 70), 0, 0, size, size);
        sctx.restore();
      },
      move(p) {
        const s = Tools.state;
        if (!s.painting) return;
        const layer = s.layer;
        let cur = Tools._local(p, layer);
        if (Tools._room([s.last, cur], this._size())) cur = Tools._local(p, layer);
        const ctx = layer.ctx;
        const size = this._size();
        const dx = cur.x - s.last.x, dy = cur.y - s.last.y;
        const dist = Math.hypot(dx, dy);
        const step = Math.max(1, size / 16);
        const keep = Utils.clamp(Tools.opts.strength / 100, 0.02, 0.98);
        let t = step - s.carry;
        while (t <= dist) {
          const q = { x: s.last.x + dx * t / dist, y: s.last.y + dy * t / dist };
          Tools._markDirty(q.x - size / 2 - 2, q.y - size / 2 - 2, q.x + size / 2 + 2, q.y + size / 2 + 2);
          // deposit the carried color, then pick up what is now under the brush:
          // the stamp becomes a mix of carried and underlying color
          ctx.save();
          Tools._clipSelection(ctx, layer);
          ctx.globalAlpha = keep;
          ctx.drawImage(s.stamp, q.x - size / 2, q.y - size / 2);
          ctx.restore();
          this._capture(q, false);
          t += step;
        }
        s.carry = dist - (t - step);
        s.last = cur;
        Editor.render();
      },
      up() {
        if (Tools.state.painting) { UI.refreshLayers(); Editor.render(); }
        Tools.state = {};
      },
    },

    // Blur / Sharpen share a tool (D cycles Blur, Sharpen, Smudge).
    blur: {
      hint: "Paint to blur or sharpen. Strength sets how much; lower Flow to build it up.",
      down(p, e) {
        const sharpen = Tools.opts.blurMode === "sharpen";
        Tools._beginBrush(p, e, false, (src) => sharpen ? Retouch.sharpen(src, Tools.opts.strength)
          : Retouch.blur(src, Tools.opts.strength), sharpen ? "Sharpen" : "Blur");
      },
      move(p, e) { Tools._brushTo(p, e); },
      up() {
        if (Tools.state.painting) UI.refreshLayers();
        Tools.state = {};
      },
    },

    dodge: {
      hint: "Drag to lighten (dodge) or darken (burn) the chosen tonal range.",
      down(p, e) {
        const burn = Tools.opts.dodgeMode === "burn";
        Tools._beginBrush(p, e, false, (src) => Retouch.dodgeBurn(src, burn, Tools.opts.range, Tools.opts.exposure),
          burn ? "Burn" : "Dodge");
      },
      move(p, e) { Tools._brushTo(p, e); },
      up() {
        if (Tools.state.painting) UI.refreshLayers();
        Tools.state = {};
      },
    },

    sponge: {
      hint: "Drag to change saturation, vibrance or temperature.",
      down(p, e) {
        Tools._beginBrush(p, e, false, (src) => Retouch.sponge(src, Tools.opts.spongeMode,
          Tools.opts.spongeDir !== "decrease", Tools.opts.exposure), "Sponge");
      },
      move(p, e) { Tools._brushTo(p, e); },
      up() {
        if (Tools.state.painting) UI.refreshLayers();
        Tools.state = {};
      },
    },

    // Replaces color while keeping the shading underneath: each mode takes
    // the matching component(s) from the brush color.
    colorReplace: blendBrush("Color replace", "Paint over an area to swap its color for the brush color.", () => {
      const ops = { auto: "color", hue: "hue", saturation: "saturation", brightness: "luminosity", fill: "source-over" };
      const soft = Tools.opts.hardTip ? 0 : Tools.opts.size / 6;
      Tools._blendStroke(ops[Tools.opts.replaceMode] || "color", Tools.color, Tools.opts.opacity / 100, soft);
    }),

    zoom: {
      hint: "Click to zoom in, Alt+click to zoom out.",
      down(p, e) {
        const s = Editor.clientToScreen(e.clientX, e.clientY);
        Editor.setZoom(Editor.view.zoom * (e.altKey ? 0.5 : 2), s.x, s.y);
      },
    },

    hand: {
      hint: "Drag to pan. Mouse wheel zooms.",
      down(p, e) {
        Tools.state = { panning: true, sx: e.clientX, sy: e.clientY, panX: Editor.view.panX, panY: Editor.view.panY };
      },
      move(p, e) {
        const s = Tools.state;
        if (!s.panning) return;
        Editor.view.panX = s.panX + (e.clientX - s.sx) * Editor.dpr;
        Editor.view.panY = s.panY + (e.clientY - s.sy) * Editor.dpr;
        Editor.render();
      },
      up() { Tools.state = {}; },
    },
  },

  applyCrop() {
    if (this.cropRect) {
      Editor.cropTo(this.cropRect);
      this.cropRect = null;
      UI.renderToolOptions();
    }
  },

  cancelCrop() {
    this.cropRect = null;
    UI.renderToolOptions();
    Editor.render();
  },

  // ---- overlays (screen space) ----------------------------------------------

  drawOverlay(ctx) {
    // pending crop: dim outside, rule-of-thirds grid inside
    if (this.current === "crop" && this.cropRect) {
      const r = Editor.docToScreenRect(this.cropRect);
      const c = Editor.canvas;
      ctx.fillStyle = "rgba(0,0,0,.55)";
      ctx.fillRect(0, 0, c.width, r.y);
      ctx.fillRect(0, r.y, r.x, r.h);
      ctx.fillRect(r.x + r.w, r.y, c.width - r.x - r.w, r.h);
      ctx.fillRect(0, r.y + r.h, c.width, c.height - r.y - r.h);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
      ctx.strokeStyle = "rgba(255,255,255,.35)";
      for (let i = 1; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(r.x + r.w * i / 3, r.y); ctx.lineTo(r.x + r.w * i / 3, r.y + r.h);
        ctx.moveTo(r.x, r.y + r.h * i / 3); ctx.lineTo(r.x + r.w, r.y + r.h * i / 3);
        ctx.stroke();
      }
    }

    // clone source marker
    if (this.current === "clone" && this.cloneSource) {
      const p = Editor.docToScreen(this.cloneSource.x, this.cloneSource.y);
      ctx.strokeStyle = "#4f8fe0";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x - 6, p.y); ctx.lineTo(p.x + 6, p.y);
      ctx.moveTo(p.x, p.y - 6); ctx.lineTo(p.x, p.y + 6);
      ctx.stroke();
    }

    if (this.current === "lasso") Lasso.drawOverlay(ctx);
    Transform.drawOverlay(ctx);

    // brush size cursor
    if (this.brushLike.includes(this.current) && Editor.pointer.over) {
      const radius = (this.opts.size / 2) * Editor.view.zoom;
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(0,0,0,.8)";
      ctx.beginPath();
      ctx.arc(Editor.pointer.sx, Editor.pointer.sy, Math.max(1, radius), 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.8)";
      ctx.beginPath();
      ctx.arc(Editor.pointer.sx, Editor.pointer.sy, Math.max(1, radius) + 1, 0, Math.PI * 2);
      ctx.stroke();
    }
  },
};
