"use strict";

// More adjustments and filters (Pixlr Editor's set). Same shape as filters.js:
// Filters.defs entries drive the live-preview dialog, Filters.direct entries
// apply in one click. All work on ImageData in place.
(() => {
  const F = Filters;
  const clamp255 = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
  const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

  // Blurred copy of an ImageData.
  const blurred = (img, radius) => {
    const copy = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
    F.gaussianBlur(copy, radius);
    return copy;
  };

  // Bilinear sample of src (clamped to the edges) into dst at index di.
  const sample = (src, w, h, x, y, dst, di) => {
    x = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
    y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
    const x0 = x | 0, y0 = y | 0;
    const x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0;
    const fx = x - x0, fy = y - y0;
    const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4;
    for (let k = 0; k < 4; k++) {
      dst[di + k] = (src[a + k] * (1 - fx) + src[b + k] * fx) * (1 - fy) + (src[c + k] * (1 - fx) + src[d + k] * fx) * fy;
    }
  };

  // Rebuild every pixel from a source position: map(x, y) -> [sx, sy].
  const remap = (img, map) => {
    const w = img.width, h = img.height, src = new Uint8ClampedArray(img.data), d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [sx, sy] = map(x, y);
        sample(src, w, h, sx, sy, d, (y * w + x) * 4);
      }
    }
    return img;
  };

  // Average of samples along a path per pixel (radial and zoom blur).
  const pathBlur = (img, n, at) => {
    const w = img.width, h = img.height, src = new Uint8ClampedArray(img.data), d = img.data;
    const tmp = new Float32Array(4), one = new Uint8ClampedArray(4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        tmp.fill(0);
        for (let s = 0; s < n; s++) {
          const [sx, sy] = at(x, y, n > 1 ? s / (n - 1) - 0.5 : 0);
          sample(src, w, h, sx, sy, one, 0);
          tmp[0] += one[0]; tmp[1] += one[1]; tmp[2] += one[2]; tmp[3] += one[3];
        }
        const i = (y * w + x) * 4;
        d[i] = tmp[0] / n; d[i + 1] = tmp[1] / n; d[i + 2] = tmp[2] / n; d[i + 3] = tmp[3] / n;
      }
    }
    return img;
  };

  const rng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  // Monotone curve through points [[x, y], ...] (x ascending, 0..255) -> LUT.
  const curveLUT = (pts) => {
    const n = pts.length, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const dx = [], m = [];
    for (let i = 0; i < n - 1; i++) { dx.push(xs[i + 1] - xs[i]); m.push((ys[i + 1] - ys[i]) / dx[i]); }
    const t = [m[0]];
    for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
    t.push(m[n - 2]);
    for (let i = 0; i < n - 1; i++) {
      if (m[i] === 0) { t[i] = t[i + 1] = 0; continue; }
      const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
      if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
    }
    const lut = new Uint8ClampedArray(256);
    for (let x = 0, seg = 0; x < 256; x++) {
      while (seg < n - 2 && x > xs[seg + 1]) seg++;
      const h = dx[seg], u = (x - xs[seg]) / h, u2 = u * u, u3 = u2 * u;
      lut[x] = (2 * u3 - 3 * u2 + 1) * ys[seg] + (u3 - 2 * u2 + u) * h * t[seg] +
        (-2 * u3 + 3 * u2) * ys[seg + 1] + (u3 - u2) * h * t[seg + 1];
    }
    return lut;
  };

  // Tonal weights (0..1) for a lightness 0..1.
  const shadowsW = (l) => Math.max(0, 1 - l * 2.2) ** 1.2;
  const highsW = (l) => Math.max(0, l * 2.2 - 1.2) ** 1.2;
  const midsW = (l) => Math.max(0, 1 - Math.abs(l * 2 - 1) * 1.4);

  // Add local contrast (detail) from a blurred copy, weighted toward midtones.
  const localContrast = (img, radius, amount) => {
    const b = blurred(img, radius).data, d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const l = lum(d[i], d[i + 1], d[i + 2]) / 255;
      const k = amount * (0.35 + 0.65 * midsW(l));
      d[i] = d[i] + (d[i] - b[i]) * k;
      d[i + 1] = d[i + 1] + (d[i + 1] - b[i + 1]) * k;
      d[i + 2] = d[i + 2] + (d[i + 2] - b[i + 2]) * k;
    }
    return img;
  };

  const saturate = (img, k) => {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const g = lum(d[i], d[i + 1], d[i + 2]);
      d[i] = g + (d[i] - g) * (1 + k); d[i + 1] = g + (d[i + 1] - g) * (1 + k); d[i + 2] = g + (d[i + 2] - g) * (1 + k);
    }
    return img;
  };

  // Smooth only where the change is small, keeping edges (surface blur lite).
  const selectiveBlur = (img, radius, threshold) => {
    const b = blurred(img, radius).data, d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const diff = Math.abs(d[i] - b[i]) + Math.abs(d[i + 1] - b[i + 1]) + Math.abs(d[i + 2] - b[i + 2]);
      const k = Math.max(0, 1 - diff / (threshold * 3));
      d[i] += (b[i] - d[i]) * k; d[i + 1] += (b[i + 1] - d[i + 1]) * k; d[i + 2] += (b[i + 2] - d[i + 2]) * k;
    }
    return img;
  };

  const viaCanvas = (img, draw) => {
    const c = Utils.createCanvas(img.width, img.height);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    draw(ctx, img.width, img.height);
    img.data.set(ctx.getImageData(0, 0, img.width, img.height).data);
    return img;
  };

  const P = (k, label, min, max, v, step = 1) => ({ k, label, min, max, step, v });

  Object.assign(F.defs, {
    // ---- adjustments -------------------------------------------------------------
    "curves": {
      title: "Curves",
      params: [P("shadows", "Shadows", -100, 100, 0), P("darks", "Darks", -100, 100, 0),
        P("lights", "Lights", -100, 100, 0), P("highlights", "Highlights", -100, 100, 0),
        P("black", "Black point", 0, 120, 0), P("white", "White point", 135, 255, 255)],
      fn(img, v) {
        const k = 0.45;
        const pts = [[0, v.black], [40, 40 + v.shadows * k], [96, 96 + v.darks * k],
          [160, 160 + v.lights * k], [216, 216 + v.highlights * k], [255, v.white]];
        pts.forEach(p => { p[1] = Math.max(0, Math.min(255, p[1])); });
        F.applyLUT(img, curveLUT(pts));
        return img;
      },
    },
    "color-balance": {
      title: "Color Balance",
      params: [
        P("sc", "Shadows: cyan / red", -100, 100, 0), P("sm", "Shadows: magenta / green", -100, 100, 0), P("sy", "Shadows: yellow / blue", -100, 100, 0),
        P("mc", "Midtones: cyan / red", -100, 100, 0), P("mm", "Midtones: magenta / green", -100, 100, 0), P("my", "Midtones: yellow / blue", -100, 100, 0),
        P("hc", "Highlights: cyan / red", -100, 100, 0), P("hm", "Highlights: magenta / green", -100, 100, 0), P("hy", "Highlights: yellow / blue", -100, 100, 0),
        P("keep", "Preserve luminosity", 0, 1, 1)],
      fn(img, v) {
        const d = img.data, s = 0.5;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2], l0 = lum(r, g, b), l = l0 / 255;
          const ws = shadowsW(l), wm = midsW(l), wh = highsW(l);
          let nr = r + s * (ws * v.sc + wm * v.mc + wh * v.hc);
          let ng = g + s * (ws * v.sm + wm * v.mm + wh * v.hm);
          let nb = b + s * (ws * v.sy + wm * v.my + wh * v.hy);
          if (v.keep) { const dl = l0 - lum(nr, ng, nb); nr += dl; ng += dl; nb += dl; }
          d[i] = nr; d[i + 1] = ng; d[i + 2] = nb;
        }
        return img;
      },
    },
    "highlights-shadows": {
      title: "Highlights & Shadows",
      params: [P("shadows", "Shadows", 0, 100, 35), P("highlights", "Highlights", 0, 100, 20), P("radius", "Radius", 1, 60, 20)],
      fn(img, v) {
        const b = blurred(img, v.radius).data, d = img.data;
        const sh = v.shadows / 100, hi = v.highlights / 100;
        for (let i = 0; i < d.length; i += 4) {
          const lb = lum(b[i], b[i + 1], b[i + 2]) / 255;
          const lift = sh * (1 - lb) ** 2 * 0.9, cut = hi * lb ** 2 * 0.6;
          for (let c = 0; c < 3; c++) {
            const x = d[i + c];
            d[i + c] = x + (255 - x) * lift - x * cut;
          }
        }
        return img;
      },
    },
    "mimic-hdr": {
      title: "Mimic HDR",
      params: [P("strength", "Strength", 0, 100, 50), P("radius", "Radius", 2, 60, 18), P("saturation", "Saturation", -50, 100, 20)],
      fn(img, v) {
        // lift shadows and recover highlights, then a moderate amount of local
        // contrast (more than this halos around strong edges)
        F.defs["highlights-shadows"].fn(img, { shadows: v.strength * 0.7, highlights: v.strength * 0.5, radius: v.radius * 2 });
        localContrast(img, v.radius, v.strength / 110);
        saturate(img, v.saturation / 100);
        return img;
      },
    },
    "monochrome": {
      title: "Monochrome",
      params: [P("red", "Red", -100, 200, 40), P("green", "Green", -100, 200, 40), P("blue", "Blue", -100, 200, 20),
        P("tint", "Tint", 0, 100, 0), { k: "color", label: "Tint color", type: "color", v: "#c08040" }],
      fn(img, v) {
        const d = img.data, total = v.red + v.green + v.blue || 1;
        const t = parseInt(v.color.slice(1), 16), tr = t >> 16 & 255, tg = t >> 8 & 255, tb = t & 255, k = v.tint / 100;
        for (let i = 0; i < d.length; i += 4) {
          const g = (d[i] * v.red + d[i + 1] * v.green + d[i + 2] * v.blue) / total;
          d[i] = g + (g * tr / 255 - g) * k; d[i + 1] = g + (g * tg / 255 - g) * k; d[i + 2] = g + (g * tb / 255 - g) * k;
        }
        return img;
      },
    },
    "threshold-alpha": {
      title: "Threshold Alpha",
      params: [P("level", "Level", 1, 255, 128)],
      fn(img, v) {
        const d = img.data;
        for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= v.level ? 255 : 0;
        return img;
      },
    },

    // ---- details ---------------------------------------------------------------------
    "radial-blur": {
      title: "Radial Blur",
      params: [P("amount", "Angle", 1, 60, 12), P("cx", "Center X %", 0, 100, 50), P("cy", "Center Y %", 0, 100, 50)],
      fn(img, v) {
        const cx = img.width * v.cx / 100, cy = img.height * v.cy / 100, a = v.amount * Math.PI / 180;
        return pathBlur(img, 15, (x, y, t) => {
          const c = Math.cos(a * t), s = Math.sin(a * t), dx = x - cx, dy = y - cy;
          return [cx + dx * c - dy * s, cy + dx * s + dy * c];
        });
      },
    },
    "zoom-blur": {
      title: "Zoom Blur",
      params: [P("amount", "Amount", 1, 60, 15), P("cx", "Center X %", 0, 100, 50), P("cy", "Center Y %", 0, 100, 50)],
      fn(img, v) {
        const cx = img.width * v.cx / 100, cy = img.height * v.cy / 100, a = v.amount / 100;
        return pathBlur(img, 15, (x, y, t) => {
          const k = 1 - a * (t + 0.5);
          return [cx + (x - cx) * k, cy + (y - cy) * k];
        });
      },
    },
    "smooth": {
      title: "Smooth",
      params: [P("radius", "Radius", 1, 20, 4), P("threshold", "Threshold", 1, 100, 25)],
      fn(img, v) { return selectiveBlur(img, v.radius, v.threshold); },
    },
    "remove-noise": {
      title: "Remove Noise",
      params: [P("strength", "Strength", 1, 100, 40)],
      fn(img, v) { return selectiveBlur(img, 1 + v.strength / 35, 6 + v.strength / 2.5); },
    },
    "clarity": {
      title: "Clarity",
      params: [P("amount", "Amount", -100, 100, 40), P("radius", "Radius", 4, 60, 20)],
      fn(img, v) { return localContrast(img, v.radius, v.amount / 60); },
    },
    "grain": {
      title: "Grain",
      params: [P("amount", "Amount", 1, 100, 25), P("size", "Size", 1, 4, 1), P("color", "Color", 0, 1, 0)],
      fn(img, v) {
        const w = img.width, h = img.height, d = img.data, rand = rng(7), s = v.size | 0;
        const cols = Math.ceil(w / s), rows = Math.ceil(h / s), g = new Float32Array(cols * rows * 3);
        for (let i = 0; i < g.length; i++) g[i] = (rand() + rand() + rand() - 1.5) * v.amount * 1.4;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const gi = ((y / s | 0) * cols + (x / s | 0)) * 3, i = (y * w + x) * 4;
            const l = lum(d[i], d[i + 1], d[i + 2]) / 255, k = 0.4 + 0.6 * midsW(l);
            d[i] += g[gi] * k; d[i + 1] += g[v.color ? gi + 1 : gi] * k; d[i + 2] += g[v.color ? gi + 2 : gi] * k;
          }
        }
        return img;
      },
    },
    "bloom": {
      title: "Bloom",
      params: [P("threshold", "Threshold", 0, 250, 170), P("radius", "Radius", 2, 80, 25), P("intensity", "Intensity", 0, 200, 80)],
      fn(img, v) {
        const bright = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), b = bright.data;
        for (let i = 0; i < b.length; i += 4) {
          const k = Math.max(0, lum(b[i], b[i + 1], b[i + 2]) - v.threshold) / Math.max(1, 255 - v.threshold);
          b[i] *= k; b[i + 1] *= k; b[i + 2] *= k;
        }
        F.gaussianBlur(bright, v.radius);
        const d = img.data, k = v.intensity / 100;
        for (let i = 0; i < d.length; i += 4) {
          for (let c = 0; c < 3; c++) d[i + c] = 255 - (255 - d[i + c]) * (255 - b[i + c] * k) / 255; // screen
        }
        return img;
      },
    },
    "glamour": {
      title: "Glamour",
      params: [P("amount", "Amount", 0, 100, 50), P("radius", "Softness", 2, 40, 10), P("warmth", "Warmth", -50, 50, 10)],
      fn(img, v) {
        const b = blurred(img, v.radius).data, d = img.data, k = v.amount / 100;
        for (let i = 0; i < d.length; i += 4) {
          for (let c = 0; c < 3; c++) {
            const a = d[i + c] / 255, s = b[i + c] / 255;
            const soft = s < 0.5 ? 2 * a * s + a * a * (1 - 2 * s) : 2 * a * (1 - s) + Math.sqrt(a) * (2 * s - 1);
            const glow = 1 - (1 - a) * (1 - s * 0.6);
            d[i + c] = (a + ((soft + glow) / 2 - a) * k) * 255;
          }
          d[i] += v.warmth * 0.4 * k; d[i + 2] -= v.warmth * 0.4 * k;
        }
        return img;
      },
    },
    "dehaze": {
      title: "Dehaze",
      params: [P("amount", "Amount", -100, 100, 50)],
      fn(img, v) {
        const d = img.data, w = img.width, h = img.height;
        // dark channel (per-pixel minimum, smoothed) estimates the haze
        const dark = new ImageData(w, h), dd = dark.data;
        let air = 0;
        for (let i = 0; i < d.length; i += 4) {
          const m = Math.min(d[i], d[i + 1], d[i + 2]);
          dd[i] = dd[i + 1] = dd[i + 2] = m; dd[i + 3] = 255;
          if (m > air) air = m;
        }
        F.gaussianBlur(dark, Math.max(2, Math.round(Math.min(w, h) / 60)));
        air = Math.max(160, air);
        const k = v.amount / 100;
        for (let i = 0; i < d.length; i += 4) {
          if (k >= 0) {
            const t = Math.max(0.25, 1 - 0.85 * k * dd[i] / air);
            for (let c = 0; c < 3; c++) d[i + c] = (d[i + c] - air) / t + air;
          } else {
            for (let c = 0; c < 3; c++) d[i + c] += (air - d[i + c]) * -k * 0.5;
          }
        }
        return img;
      },
    },

    // ---- glitches -----------------------------------------------------------------------
    "fringe": {
      title: "Fringe",
      params: [P("amount", "Amount", 1, 100, 25)],
      fn(img, v) {
        const w = img.width, h = img.height, src = new Uint8ClampedArray(img.data), d = img.data;
        const cx = w / 2, cy = h / 2, k = v.amount / 2500, one = new Uint8ClampedArray(4);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            sample(src, w, h, cx + (x - cx) * (1 + k), cy + (y - cy) * (1 + k), one, 0); d[i] = one[0];
            sample(src, w, h, cx + (x - cx) * (1 - k), cy + (y - cy) * (1 - k), one, 0); d[i + 2] = one[2];
          }
        }
        return img;
      },
    },
    "rgb-split": {
      title: "RGB Split",
      params: [P("amount", "Distance", 1, 100, 12), P("angle", "Angle", 0, 360, 0)],
      fn(img, v) {
        const w = img.width, h = img.height, src = new Uint8ClampedArray(img.data), d = img.data;
        const ox = Math.round(Math.cos(v.angle * Math.PI / 180) * v.amount), oy = Math.round(Math.sin(v.angle * Math.PI / 180) * v.amount);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const rx = Math.min(w - 1, Math.max(0, x - ox)), ry = Math.min(h - 1, Math.max(0, y - oy));
            const bx = Math.min(w - 1, Math.max(0, x + ox)), by = Math.min(h - 1, Math.max(0, y + oy));
            d[i] = src[(ry * w + rx) * 4];
            d[i + 2] = src[(by * w + bx) * 4 + 2];
          }
        }
        return img;
      },
    },
    "scanlines": {
      title: "Scanlines",
      params: [P("spacing", "Spacing", 2, 20, 4), P("thickness", "Thickness", 1, 10, 1), P("darkness", "Darkness", 0, 100, 45)],
      fn(img, v) {
        const w = img.width, h = img.height, d = img.data, k = 1 - v.darkness / 100;
        for (let y = 0; y < h; y++) {
          if (y % v.spacing >= v.thickness) continue;
          for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) { d[i] *= k; d[i + 1] *= k; d[i + 2] *= k; }
        }
        return img;
      },
    },
    "interference": {
      title: "Interference",
      params: [P("amount", "Amount", 1, 100, 30), P("frequency", "Frequency", 1, 100, 25), P("noise", "Noise", 0, 100, 20), P("seed", "Variation", 1, 100, 1)],
      fn(img, v) {
        const w = img.width, h = img.height, src = new Uint8ClampedArray(img.data), d = img.data, rand = rng(v.seed);
        const amp = v.amount * w / 2000, freq = v.frequency / 400;
        let jitter = 0;
        for (let y = 0; y < h; y++) {
          if (rand() < 0.04) jitter = (rand() - 0.5) * amp * 3;
          jitter *= 0.95;
          const off = Math.round(Math.sin(y * freq) * amp + jitter);
          for (let x = 0; x < w; x++) {
            const sx = Math.min(w - 1, Math.max(0, x - off)), i = (y * w + x) * 4, si = (y * w + sx) * 4;
            const n = (rand() - 0.5) * v.noise * 1.2;
            d[i] = src[si] + n; d[i + 1] = src[si + 1] + n; d[i + 2] = src[si + 2] + n; d[i + 3] = src[si + 3];
          }
        }
        return img;
      },
    },
    "slice": {
      title: "Slice",
      params: [P("count", "Slices", 1, 60, 12), P("offset", "Max offset %", 1, 50, 8), P("seed", "Variation", 1, 100, 1)],
      fn(img, v) {
        const w = img.width, h = img.height, src = new Uint8ClampedArray(img.data), d = img.data, rand = rng(v.seed);
        for (let n = 0; n < v.count; n++) {
          const y0 = Math.floor(rand() * h), bh = Math.max(1, Math.floor(rand() * h / 12));
          const off = Math.round((rand() * 2 - 1) * w * v.offset / 100);
          for (let y = y0; y < Math.min(h, y0 + bh); y++) {
            for (let x = 0; x < w; x++) {
              const sx = ((x - off) % w + w) % w, i = (y * w + x) * 4, si = (y * w + sx) * 4;
              d[i] = src[si]; d[i + 1] = src[si + 1]; d[i + 2] = src[si + 2]; d[i + 3] = src[si + 3];
            }
          }
        }
        return img;
      },
    },

    // ---- creative -----------------------------------------------------------------------------
    "wave": {
      title: "Wave",
      params: [P("amplitude", "Amplitude", 0, 100, 12), P("wavelength", "Wavelength", 4, 400, 80), P("direction", "Both directions", 0, 1, 1)],
      fn(img, v) {
        const k = 2 * Math.PI / v.wavelength;
        return remap(img, (x, y) => [x + v.amplitude * Math.sin(y * k), v.direction ? y + v.amplitude * Math.sin(x * k) : y]);
      },
    },
    "reflect": {
      title: "Reflect",
      params: [P("mode", "Mode (1 left, 2 right, 3 top, 4 bottom, 5 four-way)", 1, 5, 1)],
      fn(img, v) {
        const w = img.width, h = img.height;
        return remap(img, (x, y) => {
          if (v.mode === 1) return [x < w / 2 ? x : w - 1 - x, y];
          if (v.mode === 2) return [x >= w / 2 ? x : w - 1 - x, y];
          if (v.mode === 3) return [x, y < h / 2 ? y : h - 1 - y];
          if (v.mode === 4) return [x, y >= h / 2 ? y : h - 1 - y];
          return [x < w / 2 ? x : w - 1 - x, y < h / 2 ? y : h - 1 - y];
        });
      },
    },
    "fisheye": {
      title: "Fish Eye",
      params: [P("amount", "Amount", -100, 100, 50), P("radius", "Radius %", 10, 100, 100)],
      fn(img, v) {
        const w = img.width, h = img.height, cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 * v.radius / 100;
        const k = v.amount / 100;
        return remap(img, (x, y) => {
          const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy) / R;
          if (r >= 1 || r === 0) return [x, y];
          const rs = k >= 0 ? Math.pow(r, 1 + k * 1.2) : Math.pow(r, 1 / (1 - k * 1.2));
          return [cx + dx * rs / r, cy + dy * rs / r];
        });
      },
    },
    "kaleidoscope": {
      title: "Kaleidoscope",
      params: [P("segments", "Segments", 2, 24, 6), P("rotation", "Rotation", 0, 360, 0)],
      fn(img, v) {
        const w = img.width, h = img.height, cx = w / 2, cy = h / 2;
        const seg = Math.PI * 2 / v.segments, rot = v.rotation * Math.PI / 180;
        return remap(img, (x, y) => {
          const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
          let a = Math.atan2(dy, dx) - rot;
          a = ((a % seg) + seg) % seg;
          if (a > seg / 2) a = seg - a;
          return [cx + r * Math.cos(a + rot), cy + r * Math.sin(a + rot)];
        });
      },
    },

    // ---- stylize ------------------------------------------------------------------------------
    "mosaic": {
      title: "Mosaic",
      params: [P("size", "Tile size", 4, 120, 20), P("grout", "Grout", 0, 6, 1)],
      fn(img, v) {
        const w = img.width, h = img.height, d = img.data, s = v.size;
        for (let ty = 0; ty < h; ty += s) {
          for (let tx = 0; tx < w; tx += s) {
            let r = 0, g = 0, b = 0, a = 0, n = 0;
            for (let y = ty; y < Math.min(h, ty + s); y++) for (let x = tx; x < Math.min(w, tx + s); x++) {
              const i = (y * w + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3]; n++;
            }
            r /= n; g /= n; b /= n; a /= n;
            for (let y = ty; y < Math.min(h, ty + s); y++) for (let x = tx; x < Math.min(w, tx + s); x++) {
              const i = (y * w + x) * 4;
              const edge = x - tx < v.grout || y - ty < v.grout;
              d[i] = edge ? r * 0.55 : r; d[i + 1] = edge ? g * 0.55 : g; d[i + 2] = edge ? b * 0.55 : b; d[i + 3] = a;
            }
          }
        }
        return img;
      },
    },
    "halftone": {
      title: "Halftone",
      params: [P("size", "Dot size", 3, 60, 10), P("angle", "Angle", 0, 90, 45), P("color", "Color dots", 0, 1, 0)],
      fn(img, v) {
        const w = img.width, h = img.height, src = new Uint8ClampedArray(img.data), s = v.size;
        const a = v.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
        return viaCanvas(img, (ctx) => {
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, w, h);
          const reach = Math.hypot(w, h);
          // walk a rotated grid; sample the image at each cell center
          for (let gy = -reach; gy < reach; gy += s) {
            for (let gx = -reach; gx < reach; gx += s) {
              const x = w / 2 + gx * cos - gy * sin, y = h / 2 + gx * sin + gy * cos;
              if (x < -s || y < -s || x > w + s || y > h + s) continue;
              const px = Math.min(w - 1, Math.max(0, x | 0)), py = Math.min(h - 1, Math.max(0, y | 0));
              const i = (py * w + px) * 4;
              const l = lum(src[i], src[i + 1], src[i + 2]) / 255;
              const r = s * 0.7 * Math.sqrt(1 - l);
              if (r < 0.3) continue;
              ctx.fillStyle = v.color ? `rgb(${src[i]},${src[i + 1]},${src[i + 2]})` : "#000";
              ctx.beginPath();
              ctx.arc(x, y, r, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        });
      },
    },
  });

  Object.assign(F.direct, {
    desaturate(img) { saturate(img, -1); },
    "auto-pop"(img) {
      F.direct["auto-contrast"](img);
      localContrast(img, 12, 0.5);
      saturate(img, 0.2);
    },
    "auto-bw"(img) {
      F.direct["auto-contrast"](img);
      F.direct.grayscale(img);
      localContrast(img, 10, 0.35);
    },
    "polar"(img) {
      const w = img.width, h = img.height, cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2;
      remap(img, (x, y) => {
        const dx = x - cx, dy = y - cy;
        return [((Math.atan2(dy, dx) / (Math.PI * 2)) + 0.5) * (w - 1), Math.min(1, Math.hypot(dx, dy) / R) * (h - 1)];
      });
    },
  });
})();
