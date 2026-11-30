"use strict";

// Liquify (Q): push, grow, shrink, swirl or restore pixels, like Pixlr's.
//
// A session keeps the layer as it was when liquify started plus a
// displacement for every pixel (where its color is fetched from). Each dab
// edits the displacements under the brush and the layer is rebuilt there by
// sampling the original, so warping a spot many times doesn't blur it and
// Restore can bring any part back. The session ends when the layer is
// changed some other way (another tool, undo), and starts fresh next time.
const Liquify = {
  MODES: [["push", "Push"], ["grow", "Grow"], ["shrink", "Shrink"],
    ["swirl-right", "Swirl right"], ["swirl-left", "Swirl left"], ["restore", "Restore"]],
  s: null,
  timer: 0,

  session(layer) {
    History.track(layer.ctx);
    const s = this.s;
    if (s && s.layer === layer && s.canvas === layer.canvas && s.rev === layer.ctx.__rev) return s;
    const w = layer.canvas.width, h = layer.canvas.height;
    this.s = {
      layer, canvas: layer.canvas, w, h, rev: layer.ctx.__rev,
      src: layer.ctx.getImageData(0, 0, w, h).data,
      dx: new Float32Array(w * h), dy: new Float32Array(w * h),
    };
    return this.s;
  },

  // One dab at layer-space (cx, cy). delta is the brush movement (push only).
  dab(cx, cy, delta) {
    const st = Tools.state, s = st.session, o = Tools.opts;
    const mode = o.liquifyMode, R = Math.max(2, o.size / 2), k = o.strength / 100;
    const { w, h, dx, dy } = s;
    const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(w, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(h, Math.ceil(cy + R));
    if (x1 <= x0 || y1 <= y0) return;

    // read displacements from a copy, since neighbours get rewritten
    const m = Math.ceil(R * 0.5 + (delta ? Math.hypot(delta.x, delta.y) : 0)) + 2;
    const rx0 = Math.max(0, x0 - m), ry0 = Math.max(0, y0 - m);
    const rx1 = Math.min(w, x1 + m), ry1 = Math.min(h, y1 + m);
    const rw = rx1 - rx0, rh = ry1 - ry0;
    const odx = new Float32Array(rw * rh), ody = new Float32Array(rw * rh);
    for (let y = ry0; y < ry1; y++) {
      odx.set(dx.subarray(y * w + rx0, y * w + rx1), (y - ry0) * rw);
      ody.set(dy.subarray(y * w + rx0, y * w + rx1), (y - ry0) * rw);
    }
    const sampleD = (x, y) => {
      x = Math.min(rx1 - 1, Math.max(rx0, x)) - rx0;
      y = Math.min(ry1 - 1, Math.max(ry0, y)) - ry0;
      const ix = x | 0, iy = y | 0, jx = Math.min(rw - 1, ix + 1), jy = Math.min(rh - 1, iy + 1);
      const fx = x - ix, fy = y - iy;
      const a = iy * rw + ix, b = iy * rw + jx, c = jy * rw + ix, d = jy * rw + jx;
      return [
        (odx[a] * (1 - fx) + odx[b] * fx) * (1 - fy) + (odx[c] * (1 - fx) + odx[d] * fx) * fy,
        (ody[a] * (1 - fx) + ody[b] * fx) * (1 - fy) + (ody[c] * (1 - fx) + ody[d] * fx) * fy,
      ];
    };

    const sel = Editor.selection ? Utils.roundRect(Editor.selection) : null;
    const layer = s.layer;
    const swirl = mode === "swirl-right" ? 1 : mode === "swirl-left" ? -1 : 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const ux = x + 0.5 - cx, uy = y + 0.5 - cy;
        const r2 = (ux * ux + uy * uy) / (R * R);
        if (r2 >= 1) continue;
        if (sel) {
          const docX = x + layer.x, docY = y + layer.y;
          if (docX < sel.x || docY < sel.y || docX >= sel.x + sel.w || docY >= sel.y + sel.h) continue;
        }
        const wgt = (1 - r2) * (1 - r2);
        const i = y * w + x;
        if (mode === "restore") {
          const f = 1 - Math.min(1, 0.2 * k * wgt);
          dx[i] *= f; dy[i] *= f;
          continue;
        }
        // where this pixel's color should now come from (in the warped image)
        let px, py;
        if (mode === "push") {
          px = x - wgt * delta.x * k; py = y - wgt * delta.y * k;
        } else if (swirl) {
          const a = swirl * 0.12 * k * wgt, cos = Math.cos(a), sin = Math.sin(a);
          px = cx - 0.5 + ux * cos - uy * sin; py = cy - 0.5 + ux * sin + uy * cos;
        } else {
          const f = mode === "grow" ? 1 - 0.06 * k * wgt : 1 + 0.06 * k * wgt;
          px = cx - 0.5 + ux * f; py = cy - 0.5 + uy * f;
        }
        const [sdx, sdy] = sampleD(px, py);
        dx[i] = sdx + px - x;
        dy[i] = sdy + py - y;
      }
    }
    this.render(s, x0, y0, x1, y1);
  },

  // Rebuild part of the layer from the original through the displacements.
  render(s, x0, y0, x1, y1) {
    const { w, h, src, dx, dy } = s;
    const bw = x1 - x0, bh = y1 - y0;
    const img = new ImageData(bw, bh), d = img.data;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x;
        const sx = x + dx[i], sy = y + dy[i];
        const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
        const o = ((y - y0) * bw + (x - x0)) * 4;
        // bilinear, transparent outside the layer
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < 4; k++) {
          const qx = ix + (k & 1), qy = iy + (k >> 1);
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          const wt = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
          const j = (qy * w + qx) * 4, al = src[j + 3] * wt;
          r += src[j] * al; g += src[j + 1] * al; b += src[j + 2] * al; a += al;
        }
        if (a > 0) { d[o] = r / a; d[o + 1] = g / a; d[o + 2] = b / a; d[o + 3] = a; }
      }
    }
    s.layer.ctx.putImageData(img, x0, y0);
    s.rev = s.layer.ctx.__rev;
  },

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
  },
};

Tools.defs.liquify = {
  hint: "Drag to push pixels; hold to grow, shrink or swirl. Restore paints them back.",
  down(p) {
    const layer = Editor.activeLayer();
    if (!layer || !layer.visible) return;
    const label = Liquify.MODES.find(m => m[0] === Tools.opts.liquifyMode)[1];
    History.record("Liquify: " + label.toLowerCase());
    const session = Liquify.session(layer); // after recording: undo comes back here
    const local = Tools._local(p, layer);
    Tools.state = { layer, session, last: local, painting: true };
    if (Tools.opts.liquifyMode !== "push") {
      Liquify.dab(local.x, local.y);
      // keep working while the mouse is held still
      Liquify.stop();
      Liquify.timer = setInterval(() => {
        const s = Tools.state;
        if (!s.painting) return Liquify.stop();
        Liquify.dab(s.last.x, s.last.y);
        Editor.render();
      }, 40);
    }
    Editor.render();
  },
  move(p) {
    const s = Tools.state;
    if (!s.painting) return;
    const cur = Tools._local(p, s.layer);
    const ddx = cur.x - s.last.x, ddy = cur.y - s.last.y;
    const dist = Math.hypot(ddx, ddy);
    if (dist < 0.5) return;
    if (Tools.opts.liquifyMode === "push") {
      // small steps so the pushed pixels follow the drag smoothly
      const step = Math.max(1, Tools.opts.size / 10);
      const n = Math.ceil(dist / step);
      for (let i = 1; i <= n; i++) {
        Liquify.dab(s.last.x + ddx * i / n, s.last.y + ddy * i / n, { x: ddx / n, y: ddy / n });
      }
    } else {
      const step = Math.max(2, Tools.opts.size / 6);
      for (let t = step; t <= dist; t += step) Liquify.dab(s.last.x + ddx * t / dist, s.last.y + ddy * t / dist);
    }
    s.last = cur;
    Editor.render();
  },
  up() {
    Liquify.stop();
    if (Tools.state.painting) UI.refreshLayers();
    Tools.state = {};
  },
};
