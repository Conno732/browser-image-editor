"use strict";

// Free transform (Ctrl+R). Lifts the active layer's pixels, or the selected
// part of them, into a box with move, scale and rotate handles. Enter or
// Apply bakes the result into the layer; Esc or Cancel puts it back.
//
// The box is described by its center (cx, cy) in document coords, the
// source size (w, h), scale (sx, sy; negative means flipped) and angle.
const Transform = {
  active: null,
  lockAspect: false,
  HANDLES: [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]],

  // mode: "transform" (Ctrl+R) or "distort" (Ctrl+K, see distort.js)
  begin(mode = "transform") {
    if (this.active || !Editor.doc) return;
    const layer = Editor.activeLayer();
    if (!layer || !layer.visible) return;
    let region; // document coords
    if (Editor.selection) {
      region = Utils.roundRect(Editor.selection);
    } else {
      const b = Utils.alphaBounds(layer.canvas);
      if (!b) { UI.setHint("This layer is empty."); return; }
      region = { x: b.x + layer.x, y: b.y + layer.y, w: b.w, h: b.h };
    }
    if (region.w < 1 || region.h < 1) return;

    History.record(mode === "distort" ? "Free distort" : "Free transform");
    const src = Utils.createCanvas(region.w, region.h);
    const sctx = src.getContext("2d");
    Editor.clipToSelection(sctx, region.x, region.y); // lasso: lift only what's inside
    sctx.drawImage(layer.canvas, layer.x - region.x, layer.y - region.y);
    const before = Utils.cloneCanvas(layer.canvas);
    layer.ctx.save();
    Editor.clipToSelection(layer.ctx, layer.x, layer.y);
    layer.ctx.clearRect(region.x - layer.x, region.y - layer.y, region.w, region.h);
    layer.ctx.restore();

    this.active = {
      layer, before, src, w: region.w, h: region.h,
      cx: region.x + region.w / 2, cy: region.y + region.h / 2,
      sx: 1, sy: 1, angle: 0,
      mode,
      quad: mode === "distort" ? [
        { x: region.x, y: region.y }, { x: region.x + region.w, y: region.y },
        { x: region.x + region.w, y: region.y + region.h }, { x: region.x, y: region.y + region.h },
      ] : null,
      srcData: mode === "distort" ? src.getContext("2d").getImageData(0, 0, region.w, region.h) : null,
      warp: null,
      selection: Editor.selection ? { ...Editor.selection } : null,
      prevTool: Tools.current === "transform" ? "move" : Tools.current,
    };
    Editor.selection = null;
    Tools.set("transform");
    if (mode === "distort") UI.setHint(this.readout() + ". Enter applies, Esc cancels.");
  },

  apply() {
    const t = this.active;
    this.finish(true);
    if (t) Tools.set(t.prevTool);
  },

  cancel() {
    const t = this.active;
    this.finish(false);
    if (t) Tools.set(t.prevTool);
  },

  // Bake (apply) or restore (cancel) without changing the current tool.
  finish(apply) {
    const t = this.active;
    if (!t) return;
    this.active = null;
    const layer = t.layer;
    if (apply) {
      // New layer canvas covers the old one plus the transformed box,
      // bounded to one document size around the document.
      const q = this.corners(t);
      const W = Editor.doc.width, H = Editor.doc.height;
      const x0 = Math.max(-W, Math.floor(Math.min(layer.x, ...q.map(p => p.x))));
      const y0 = Math.max(-H, Math.floor(Math.min(layer.y, ...q.map(p => p.y))));
      const x1 = Math.min(2 * W, Math.ceil(Math.max(layer.x + layer.canvas.width, ...q.map(p => p.x))));
      const y1 = Math.min(2 * H, Math.ceil(Math.max(layer.y + layer.canvas.height, ...q.map(p => p.y))));
      const c = Utils.createCanvas(Math.max(1, x1 - x0), Math.max(1, y1 - y0));
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(layer.canvas, layer.x - x0, layer.y - y0);
      if (t.mode === "distort") {
        const warp = Distort.render(t, 1); // full resolution
        ctx.drawImage(warp.canvas, warp.x - x0, warp.y - y0);
      } else {
        ctx.imageSmoothingQuality = "high";
        ctx.translate(t.cx - x0, t.cy - y0);
        ctx.rotate(t.angle);
        ctx.scale(t.sx, t.sy);
        ctx.drawImage(t.src, -t.w / 2, -t.h / 2);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      layer.canvas = c;
      layer.ctx = ctx;
      layer.x = x0;
      layer.y = y0;
    } else {
      layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
      layer.ctx.drawImage(t.before, 0, 0);
      Editor.selection = t.selection;
      History.undoStack.pop(); // the record made by begin()
      UI.renderHistory();
    }
    Editor.render();
    UI.refreshLayers();
  },

  // ---- geometry -------------------------------------------------------------

  // Box-local point (u, v), relative to the source center, -> document.
  toDoc(t, u, v) {
    const x = u * t.sx, y = v * t.sy;
    const cos = Math.cos(t.angle), sin = Math.sin(t.angle);
    return { x: t.cx + x * cos - y * sin, y: t.cy + x * sin + y * cos };
  },

  // Document point -> offset from the center in the box's rotated frame.
  toBox(t, p) {
    const dx = p.x - t.cx, dy = p.y - t.cy;
    const cos = Math.cos(t.angle), sin = Math.sin(t.angle);
    return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
  },

  corners(t) {
    if (t.mode === "distort") return t.quad;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([hx, hy]) => this.toDoc(t, hx * t.w / 2, hy * t.h / 2));
  },

  // Screen position of the rotate handle: past the top edge, outward.
  rotateHandle(t) {
    const c = Editor.docToScreen(t.cx, t.cy);
    const top = this.toDoc(t, 0, -t.h / 2);
    const m = Editor.docToScreen(top.x, top.y);
    let dx = m.x - c.x, dy = m.y - c.y;
    const len = Math.hypot(dx, dy) || 1;
    const off = 26 * Editor.dpr;
    return { x: m.x + dx / len * off, y: m.y + dy / len * off, from: m };
  },

  hitTest(screen) {
    const t = this.active;
    if (t.mode === "distort") return Distort.hitTest(t, screen);
    const r = 8 * Editor.dpr;
    const rh = this.rotateHandle(t);
    if (Math.hypot(screen.x - rh.x, screen.y - rh.y) <= r) return { kind: "rotate" };
    for (const [hx, hy] of this.HANDLES) {
      const d = this.toDoc(t, hx * t.w / 2, hy * t.h / 2);
      const s = Editor.docToScreen(d.x, d.y);
      if (Math.hypot(screen.x - s.x, screen.y - s.y) <= r) return { kind: "scale", hx, hy };
    }
    const p = Editor.screenToDoc(screen.x, screen.y);
    const b = this.toBox(t, p);
    if (Math.abs(b.x) <= Math.abs(t.sx) * t.w / 2 && Math.abs(b.y) <= Math.abs(t.sy) * t.h / 2) {
      return { kind: "move" };
    }
    return { kind: "rotate" };
  },

  cursorFor(hit) {
    if (hit.kind === "move") return "move";
    if (hit.kind === "rotate") return "alias";
    if (hit.kind === "corner" || hit.kind === "edge") return "crosshair";
    if (hit.kind === "none") return "default";
    const t = this.active;
    const d = this.toDoc(t, hit.hx * t.w / 2, hit.hy * t.h / 2);
    const deg = (Math.atan2(d.y - t.cy, d.x - t.cx) * 180 / Math.PI + 360 + 22.5) % 180;
    return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][Math.floor(deg / 45)];
  },

  // ---- gestures -------------------------------------------------------------

  down(p) {
    const t = this.active;
    if (!t) return;
    const hit = this.hitTest(Editor.docToScreen(p.x, p.y));
    Tools.state = {
      hit, p0: p, cx0: t.cx, cy0: t.cy, sx0: t.sx, sy0: t.sy, angle0: t.angle, dragging: true,
      quad0: t.quad ? t.quad.map(q => ({ ...q })) : null,
      anchor: hit.kind === "scale" ? this.toDoc(t, -hit.hx * t.w / 2, -hit.hy * t.h / 2) : null,
    };
  },

  move(p, e) {
    const t = this.active, s = Tools.state;
    if (!t || !s.dragging) return;
    const shift = e && e.shiftKey;
    if (t.mode === "distort") {
      Distort.drag(t, s, p);
    } else if (s.hit.kind === "move") {
      t.cx = s.cx0 + p.x - s.p0.x;
      t.cy = s.cy0 + p.y - s.p0.y;
    } else if (s.hit.kind === "rotate") {
      let a = s.angle0 + Math.atan2(p.y - t.cy, p.x - t.cx) - Math.atan2(s.p0.y - t.cy, s.p0.x - t.cx);
      if (shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      t.angle = a;
    } else {
      this.scaleTo(p, s, this.lockAspect !== !!shift);
    }
    UI.setHint(this.readout());
    Editor.render();
  },

  // Drag a handle: the opposite handle stays put.
  scaleTo(p, s, lock) {
    const t = this.active;
    const { hx, hy } = s.hit;
    const cos = Math.cos(t.angle), sin = Math.sin(t.angle);
    const dx = p.x - s.anchor.x, dy = p.y - s.anchor.y;
    const bx = dx * cos + dy * sin, by = -dx * sin + dy * cos;
    let sx = hx ? bx / (hx * t.w) : s.sx0;
    let sy = hy ? by / (hy * t.h) : s.sy0;
    if (lock) {
      if (hx && hy) {
        const k = Math.max(Math.abs(sx / s.sx0), Math.abs(sy / s.sy0));
        sx = Math.sign(sx || 1) * Math.abs(s.sx0) * k;
        sy = Math.sign(sy || 1) * Math.abs(s.sy0) * k;
      } else if (hx) {
        sy = s.sy0 * Math.abs(sx / s.sx0);
      } else {
        sx = s.sx0 * Math.abs(sy / s.sy0);
      }
    }
    // keep at least one pixel
    if (Math.abs(sx * t.w) < 1) sx = Math.sign(sx || 1) / t.w;
    if (Math.abs(sy * t.h) < 1) sy = Math.sign(sy || 1) / t.h;
    t.sx = sx;
    t.sy = sy;
    const ox = sx * hx * t.w / 2, oy = sy * hy * t.h / 2;
    t.cx = s.anchor.x + ox * cos - oy * sin;
    t.cy = s.anchor.y + ox * sin + oy * cos;
  },

  up() {
    Tools.state = {};
    UI.renderToolOptions();
  },

  hover(p) {
    if (!this.active) return;
    Editor.canvas.style.cursor = this.cursorFor(this.hitTest(Editor.docToScreen(p.x, p.y)));
  },

  nudge(dx, dy) {
    const t = this.active;
    if (!t) return;
    if (t.mode === "distort") {
      t.quad = t.quad.map(q => ({ x: q.x + dx, y: q.y + dy }));
      t.warp = null;
    } else {
      t.cx += dx;
      t.cy += dy;
    }
    Editor.render();
  },

  flip(axis) {
    const t = this.active;
    if (!t) return;
    if (axis === "h") t.sx = -t.sx; else t.sy = -t.sy;
    Editor.render();
  },

  rotateBy(rad) {
    const t = this.active;
    if (!t) return;
    t.angle += rad;
    Editor.render();
    UI.renderToolOptions();
  },

  readout() {
    const t = this.active;
    if (!t) return "";
    if (t.mode === "distort") return "Drag a corner to distort, an edge to move two corners, inside to move";
    const deg = ((t.angle * 180 / Math.PI) % 360 + 540) % 360 - 180;
    return `W ${Math.round(Math.abs(t.sx) * 100)}%  H ${Math.round(Math.abs(t.sy) * 100)}%  ${Math.round(deg)}°`;
  },

  // ---- drawing --------------------------------------------------------------

  // Called by the renderer right after the transformed layer, in doc space.
  drawContent(ctx) {
    const t = this.active;
    if (t.mode === "distort") { Distort.drawPreview(t, ctx); return; }
    ctx.save();
    ctx.translate(t.cx, t.cy);
    ctx.rotate(t.angle);
    ctx.scale(t.sx, t.sy);
    ctx.drawImage(t.src, -t.w / 2, -t.h / 2);
    ctx.restore();
  },

  drawOverlay(ctx) {
    const t = this.active;
    if (!t) return;
    if (t.mode === "distort") { Distort.drawOverlay(t, ctx); return; }
    const pts = this.corners(t).map(p => Editor.docToScreen(p.x, p.y));
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#4f8fe0";
    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath();
    ctx.stroke();

    const rh = this.rotateHandle(t);
    ctx.beginPath();
    ctx.moveTo(rh.from.x, rh.from.y);
    ctx.lineTo(rh.x, rh.y);
    ctx.stroke();

    const size = 4 * Editor.dpr;
    ctx.fillStyle = "#fff";
    for (const [hx, hy] of this.HANDLES) {
      const d = this.toDoc(t, hx * t.w / 2, hy * t.h / 2);
      const s = Editor.docToScreen(d.x, d.y);
      ctx.fillRect(s.x - size, s.y - size, size * 2, size * 2);
      ctx.strokeRect(s.x - size + 0.5, s.y - size + 0.5, size * 2 - 1, size * 2 - 1);
    }
    ctx.beginPath();
    ctx.arc(rh.x, rh.y, size + 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  },
};

// Tool entry: Ctrl+R or Edit > Free Transform. Choosing another tool applies.
Tools.defs.transform = {
  hint: "Drag inside to move, handles to scale, outside to rotate. Shift snaps. Enter applies, Esc cancels.",
  down: (p, e) => Transform.down(p, e),
  move: (p, e) => Transform.move(p, e),
  up: () => Transform.up(),
  hover: (p) => Transform.hover(p),
};
