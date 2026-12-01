"use strict";

// Lasso (L): freehand or polygon selections. A shaped selection is the
// usual box {x, y, w, h} (clipped to the document) plus `poly`, its outline
// in document coords; see Editor.selectionPath and friends in editor.js.
const Lasso = {
  CLOSE_PX: 8, // screen px: clicking this close to the first point closes the polygon

  // Make a selection from an outline, or clear it if the outline is too
  // small, as one history step. prev: the selection before the gesture.
  // mode: "new", or "add" / "subtract" (Shift / Alt) against prev.
  select(points, prev = Editor.selection, mode = "new") {
    Editor.selection = null;
    if (points.length >= 3) {
      const xs = points.map(p => p.x), ys = points.map(p => p.y);
      const minX = Math.min(...xs), minY = Math.min(...ys);
      const box = Utils.intersectRect(
        { x: Math.floor(minX), y: Math.floor(minY), w: Math.ceil(Math.max(...xs)) - Math.floor(minX), h: Math.ceil(Math.max(...ys)) - Math.floor(minY) },
        { x: 0, y: 0, w: Editor.doc.width, h: Editor.doc.height });
      if (box && box.w >= 2 && box.h >= 2) Editor.selection = { ...box, poly: points.map(p => ({ x: p.x, y: p.y })) };
    }
    if (mode !== "new") {
      if (Editor.selection) { Sel.apply(Sel.toMask(Editor.selection), mode, "Lasso select", prev); return; }
      Editor.selection = prev; // nothing drawn: leave things as they were
    } else {
      Editor.commitSelection(prev, Editor.selection ? "Lasso select" : "Deselect");
    }
    Editor.render();
    UI.renderToolOptions();
  },

  // Ellipse outline filling the box r.
  ellipse(r) {
    const n = Math.max(24, Math.min(256, Math.round((r.w + r.h) / 4)));
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push({ x: r.x + r.w / 2 + Math.cos(a) * r.w / 2, y: r.y + r.h / 2 + Math.sin(a) * r.h / 2 });
    }
    return pts;
  },

  nearStart(p) {
    const pts = Tools.state.poly;
    if (!pts || pts.length < 3) return false;
    const a = Editor.docToScreen(pts[0].x, pts[0].y), b = Editor.docToScreen(p.x, p.y);
    return Math.hypot(a.x - b.x, a.y - b.y) <= this.CLOSE_PX * Editor.dpr;
  },

  // Polygon in progress?
  pending() { return Tools.current === "lasso" && !!Tools.state.poly; },
  finish() {
    const { poly, prev, mode } = Tools.state;
    Tools.state = {};
    if (poly) this.select(poly, prev, mode);
  },
  // Drop the polygon in progress and put the old selection back.
  cancel() {
    if (Tools.state.poly) Editor.selection = Tools.state.prev;
    Tools.state = {};
    Editor.render();
    UI.renderToolOptions();
  },
  undoPoint() {
    const pts = Tools.state.poly;
    if (!pts) return;
    pts.pop();
    if (!pts.length) Tools.state = {};
    Editor.render();
  },

  drawOverlay(ctx) {
    const s = Tools.state;
    const pts = s.trace || s.poly;
    if (!pts || !pts.length) return;
    const scr = pts.map(p => Editor.docToScreen(p.x, p.y));
    if (s.poly && s.hover) scr.push(Editor.docToScreen(s.hover.x, s.hover.y));
    ctx.save();
    ctx.lineWidth = 1;
    ctx.beginPath();
    scr.forEach((p, i) => i ? ctx.lineTo(p.x + 0.5, p.y + 0.5) : ctx.moveTo(p.x + 0.5, p.y + 0.5));
    ctx.strokeStyle = "rgba(0,0,0,.8)";
    ctx.stroke();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.setLineDash([]);
    if (s.poly) {
      // vertices, with the first one highlighted when the next click would close
      const close = s.hover && this.nearStart(s.hover);
      scr.slice(0, s.poly.length).forEach((p, i) => {
        const r = (i === 0 && close ? 5 : 3) * Editor.dpr;
        ctx.fillStyle = i === 0 && close ? "#4f8fe0" : "#fff";
        ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
        ctx.strokeStyle = "#000";
        ctx.strokeRect(p.x - r + 0.5, p.y - r + 0.5, r * 2 - 1, r * 2 - 1);
      });
    }
    ctx.restore();
  },
};

Tools.defs.lasso = {
  hint: "Freehand: drag around an area. Polygon: click corners, then click the first point, double-click or press Enter. Shift adds, Alt subtracts.",
  down(p, e) {
    if (Tools.opts.lassoMode === "polygon") {
      const s = Tools.state;
      if (!s.poly) {
        Tools.state = { poly: [{ x: p.x, y: p.y }], hover: p, prev: Editor.selection, mode: Sel.modeOf(e) };
        Editor.selection = null;
      } else if ((e && e.detail >= 2) || Lasso.nearStart(p)) {
        Lasso.finish();
        return;
      } else {
        s.poly.push({ x: p.x, y: p.y });
      }
      Editor.render();
      UI.renderToolOptions();
      return;
    }
    Tools.state = { trace: [{ x: p.x, y: p.y }], prev: Editor.selection, mode: Sel.modeOf(e) };
    Editor.selection = null;
    Editor.render();
  },
  move(p) {
    const s = Tools.state;
    if (s.poly) { s.hover = p; Editor.render(); return; }
    if (!s.trace) return;
    const last = s.trace[s.trace.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) < 1 / Editor.view.zoom) return;
    s.trace.push({ x: p.x, y: p.y });
    Editor.render();
  },
  hover(p) {
    const s = Tools.state;
    if (!s.poly) return;
    s.hover = p;
    Editor.render();
  },
  up() {
    const s = Tools.state;
    if (!s.trace) return; // polygon: keep collecting points
    Tools.state = {};
    Lasso.select(s.trace, s.prev, s.mode);
  },
};
