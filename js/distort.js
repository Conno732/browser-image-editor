"use strict";

// Free distort (Ctrl+K): the lifted pixels are mapped onto a quad whose four
// corners move independently, with true perspective. Canvas 2D can only do
// affine transforms, so the picture is rebuilt pixel by pixel through the
// inverse of the square-to-quad homography (Heckbert's closed form). While
// dragging, the preview is rendered at reduced resolution for big areas.
// The gesture/apply/cancel plumbing is shared with Transform (transform.js).
const Distort = {
  PREVIEW_PIXELS: 500000,

  // Homography taking the unit square (0,0) (1,0) (1,1) (0,1) to quad
  // corners q[0..3] (top-left, top-right, bottom-right, bottom-left), as a
  // row-major 3x3 matrix.
  squareToQuad(q) {
    const [p0, p1, p2, p3] = q;
    const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
    const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
    let g = 0, h = 0;
    if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
      const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
      g = (dx3 * dy2 - dx2 * dy3) / det;
      h = (dx1 * dy3 - dx3 * dy1) / det;
    }
    return [
      p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x,
      p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y,
      g, h, 1,
    ];
  },

  invert(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C || 1e-12;
    return [
      A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
      B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
      C / det, -(a * h - b * g) / det, (a * e - b * d) / det,
    ];
  },

  // The warped picture in a canvas covering the quad's bounding box (doc
  // coords), rendered at `scale` (1 = full resolution).
  render(t, scale) {
    const q = t.quad;
    const W = Editor.doc.width, H = Editor.doc.height;
    const x0 = Math.max(-W, Math.floor(Math.min(...q.map(p => p.x))));
    const y0 = Math.max(-H, Math.floor(Math.min(...q.map(p => p.y))));
    const x1 = Math.min(2 * W, Math.ceil(Math.max(...q.map(p => p.x))));
    const y1 = Math.min(2 * H, Math.ceil(Math.max(...q.map(p => p.y))));
    const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
    const ow = Math.max(1, Math.ceil(bw * scale)), oh = Math.max(1, Math.ceil(bh * scale));
    const inv = this.invert(this.squareToQuad(q));
    const out = new ImageData(ow, oh), d = out.data;
    const src = t.srcData.data, sw = t.w, sh = t.h;
    for (let oy = 0; oy < oh; oy++) {
      const Y = y0 + (oy + 0.5) * bh / oh;
      for (let ox = 0; ox < ow; ox++) {
        const X = x0 + (ox + 0.5) * bw / ow;
        const w = inv[6] * X + inv[7] * Y + inv[8];
        const u = (inv[0] * X + inv[1] * Y + inv[2]) / w;
        const v = (inv[3] * X + inv[4] * Y + inv[5]) / w;
        if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) continue;
        // bilinear sample of the source
        let sx = u * sw - 0.5, sy = v * sh - 0.5;
        sx = sx < 0 ? 0 : sx > sw - 1 ? sw - 1 : sx;
        sy = sy < 0 ? 0 : sy > sh - 1 ? sh - 1 : sy;
        const ix = sx | 0, iy = sy | 0;
        const jx = ix + 1 < sw ? ix + 1 : ix, jy = iy + 1 < sh ? iy + 1 : iy;
        const fx = sx - ix, fy = sy - iy;
        const i00 = (iy * sw + ix) * 4, i10 = (iy * sw + jx) * 4, i01 = (jy * sw + ix) * 4, i11 = (jy * sw + jx) * 4;
        const o = (oy * ow + ox) * 4;
        for (let k = 0; k < 4; k++) {
          d[o + k] = (src[i00 + k] * (1 - fx) + src[i10 + k] * fx) * (1 - fy) +
                     (src[i01 + k] * (1 - fx) + src[i11 + k] * fx) * fy;
        }
      }
    }
    const canvas = Utils.createCanvas(ow, oh);
    canvas.getContext("2d").putImageData(out, 0, 0);
    return { canvas, x: x0, y: y0, w: bw, h: bh };
  },

  drawPreview(t, ctx) {
    if (!t.warp) {
      const xs = t.quad.map(p => p.x), ys = t.quad.map(p => p.y);
      const area = Math.max(1, (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)));
      t.warp = this.render(t, Math.min(1, Math.sqrt(this.PREVIEW_PIXELS / area)));
    }
    ctx.drawImage(t.warp.canvas, t.warp.x, t.warp.y, t.warp.w, t.warp.h);
  },

  // ---- handles --------------------------------------------------------------------

  edgeMid(t, i) {
    const a = t.quad[i], b = t.quad[(i + 1) % 4];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  },

  inside(q, p) {
    let hit = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      if ((q[i].y > p.y) !== (q[j].y > p.y) &&
          p.x < (q[j].x - q[i].x) * (p.y - q[i].y) / (q[j].y - q[i].y) + q[i].x) hit = !hit;
    }
    return hit;
  },

  hitTest(t, screen) {
    const r = 9 * Editor.dpr;
    const near = (d) => { const s = Editor.docToScreen(d.x, d.y); return Math.hypot(screen.x - s.x, screen.y - s.y) <= r; };
    for (let i = 0; i < 4; i++) if (near(t.quad[i])) return { kind: "corner", i };
    for (let i = 0; i < 4; i++) if (near(this.edgeMid(t, i))) return { kind: "edge", i };
    if (this.inside(t.quad, Editor.screenToDoc(screen.x, screen.y))) return { kind: "move" };
    return { kind: "none" };
  },

  // Drag a corner, an edge (both its corners) or the whole quad.
  drag(t, s, p) {
    const dx = p.x - s.p0.x, dy = p.y - s.p0.y;
    const moved = s.hit.kind === "corner" ? [s.hit.i]
      : s.hit.kind === "edge" ? [s.hit.i, (s.hit.i + 1) % 4]
      : s.hit.kind === "move" ? [0, 1, 2, 3] : [];
    for (const i of moved) t.quad[i] = { x: s.quad0[i].x + dx, y: s.quad0[i].y + dy };
    if (moved.length) t.warp = null;
  },

  drawOverlay(t, ctx) {
    const pts = t.quad.map(p => Editor.docToScreen(p.x, p.y));
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#4f8fe0";
    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath();
    ctx.stroke();
    const size = 4 * Editor.dpr;
    ctx.fillStyle = "#fff";
    for (const p of pts) { // corners: square handles
      ctx.fillRect(p.x - size - 1, p.y - size - 1, size * 2 + 2, size * 2 + 2);
      ctx.strokeRect(p.x - size - 0.5, p.y - size - 0.5, size * 2 + 1, size * 2 + 1);
    }
    for (let i = 0; i < 4; i++) { // edges: round handles
      const m = this.edgeMid(t, i), s = Editor.docToScreen(m.x, m.y);
      ctx.beginPath();
      ctx.arc(s.x, s.y, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  },
};
