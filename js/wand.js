"use strict";

// Selections of any shape, and the Magic Wand (W).
//
// A wand selection can be several pieces with holes, so it can't be an
// outline like the lasso's. It is stored as the usual box plus
//   rects: Int32Array of x, y, w, h — whole-pixel rectangles covering exactly
//          the selected pixels (what clipping and masking use)
//   edges: Int32Array of x1, y1, x2, y2 — the boundary lines (what's drawn)
// Sel converts any selection to and from a per-pixel mask of the document,
// which is also how selections are added to, subtracted from and inverted.
const Sel = {
  // "add" with Shift, "subtract" with Alt, otherwise a "new" selection.
  modeOf(e) {
    return e && e.shiftKey ? "add" : e && e.altKey ? "subtract" : "new";
  },

  // Document-sized mask (1 = selected) of a selection.
  toMask(sel) {
    const W = Editor.doc.width, H = Editor.doc.height, m = new Uint8Array(W * H);
    if (!sel) return m;
    const c = Utils.createCanvas(W, H), ctx = c.getContext("2d", { willReadFrequently: true });
    Editor.selectionPath(ctx, 0, 0, sel);
    ctx.fill();
    const d = ctx.getImageData(0, 0, W, H).data;
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 127 ? 1 : 0;
    return m;
  },

  // Selection covering the mask's pixels, or null if it has none.
  fromMask(m) {
    const W = Editor.doc.width, H = Editor.doc.height;
    let x0 = W, y0 = H, x1 = -1, y1 = -1, count = 0;
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++) {
        if (!m[i]) continue;
        count++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (!count) return null;
    const box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    if (count === box.w * box.h) return box; // a plain rectangle

    // rows of selected pixels, joined downward where the next row matches
    const rects = [];
    let prev = new Map();
    for (let y = y0; y <= y1; y++) {
      const cur = new Map();
      let x = x0;
      while (x <= x1) {
        if (!m[y * W + x]) { x++; continue; }
        const s = x;
        while (x <= x1 && m[y * W + x]) x++;
        const key = s * 65536 + x, at = prev.get(key);
        if (at !== undefined) { rects[at + 3]++; cur.set(key, at); }
        else { cur.set(key, rects.length); rects.push(s, y, x - s, 1); }
      }
      prev = cur;
    }

    // boundary: wherever a selected pixel meets an unselected one
    const edges = [];
    const on = (x, y) => (x >= x0 && x <= x1 && y >= y0 && y <= y1 && m[y * W + x]) ? 1 : 0;
    for (let y = y0; y <= y1 + 1; y++) {
      let start = -1;
      for (let x = x0; x <= x1 + 1; x++) {
        const edge = x <= x1 && on(x, y - 1) !== on(x, y);
        if (edge && start < 0) start = x;
        else if (!edge && start >= 0) { edges.push(start, y, x, y); start = -1; }
      }
    }
    for (let x = x0; x <= x1 + 1; x++) {
      let start = -1;
      for (let y = y0; y <= y1 + 1; y++) {
        const edge = y <= y1 && on(x - 1, y) !== on(x, y);
        if (edge && start < 0) start = y;
        else if (!edge && start >= 0) { edges.push(x, start, x, y); start = -1; }
      }
    }
    return { ...box, rects: Int32Array.from(rects), edges: Int32Array.from(edges) };
  },

  // Make the mask the selection (or add it to / subtract it from prev), as
  // one history step.
  apply(mask, mode, label, prev = Editor.selection) {
    if (mode !== "new" && prev) {
      const base = this.toMask(prev);
      if (mode === "add") for (let i = 0; i < base.length; i++) base[i] |= mask[i];
      else for (let i = 0; i < base.length; i++) base[i] &= mask[i] ^ 1;
      mask = base;
    } else if (mode === "subtract") {
      mask = new Uint8Array(mask.length); // nothing to subtract from
    }
    Editor.selection = this.fromMask(mask);
    Editor.commitSelection(prev, Editor.selection ? label : "Deselect");
    Editor.render();
    UI.renderToolOptions();
  },

  invert() {
    if (!Editor.doc) return;
    const m = this.toMask(Editor.selection);
    for (let i = 0; i < m.length; i++) m[i] ^= 1;
    this.apply(m, "new", "Invert selection");
  },
};

const Wand = {
  // Mask of the pixels like the one at (x, y): each channel within tol.
  // d is RGBA for a W x H picture. contiguous: only pixels connected to it.
  mask(d, W, H, x, y, tol, contiguous) {
    const m = new Uint8Array(W * H);
    const j0 = (y * W + x) * 4;
    const tr = d[j0], tg = d[j0 + 1], tb = d[j0 + 2], ta = d[j0 + 3];
    const match = (i) => {
      const j = i * 4;
      return Math.abs(d[j] - tr) <= tol && Math.abs(d[j + 1] - tg) <= tol &&
             Math.abs(d[j + 2] - tb) <= tol && Math.abs(d[j + 3] - ta) <= tol;
    };
    if (!contiguous) {
      for (let i = 0; i < m.length; i++) if (match(i)) m[i] = 1;
      return m;
    }
    // scanline fill: take a whole run of a row, then seed the rows around it
    const stack = [x, y];
    while (stack.length) {
      const cy = stack.pop(), cx = stack.pop();
      const row = cy * W;
      if (m[row + cx] || !match(row + cx)) continue;
      let l = cx, r = cx;
      while (l > 0 && !m[row + l - 1] && match(row + l - 1)) l--;
      while (r < W - 1 && !m[row + r + 1] && match(row + r + 1)) r++;
      for (let k = l; k <= r; k++) m[row + k] = 1;
      for (const ny of [cy - 1, cy + 1]) {
        if (ny < 0 || ny >= H) continue;
        let inRun = false;
        for (let k = l; k <= r; k++) {
          const q = ny * W + k;
          if (!m[q] && match(q)) {
            if (!inRun) { stack.push(k, ny); inRun = true; }
          } else inRun = false;
        }
      }
    }
    return m;
  },
};

Tools.defs.wand = {
  hint: "Click to select similar colors. Shift+click adds, Alt+click subtracts.",
  down(p, e) {
    const doc = Editor.doc, layer = Editor.activeLayer();
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (!layer || x < 0 || y < 0 || x >= doc.width || y >= doc.height) return;
    let src;
    if (Tools.opts.wandAll) {
      src = Editor.flattenToCanvas();
    } else {
      src = Utils.createCanvas(doc.width, doc.height);
      src.getContext("2d").drawImage(layer.canvas, layer.x, layer.y);
    }
    const d = src.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, doc.width, doc.height).data;
    const m = Wand.mask(d, doc.width, doc.height, x, y, Tools.opts.tolerance, Tools.opts.wandContiguous);
    Sel.apply(m, Sel.modeOf(e), "Magic wand");
  },
};
