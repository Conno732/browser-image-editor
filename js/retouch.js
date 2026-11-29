"use strict";

// Retouch effects. Each takes the layer as it was when the stroke started and
// returns a fully-processed copy; the brush then reveals that copy through
// the stroke mask (tip, flow and pen pressure), so painting over an area
// brings the effect in gradually.
const Retouch = {
  _pixels(src, fn) {
    const c = Utils.cloneCanvas(src);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, c.width, c.height);
    fn(img.data, c.width, c.height);
    ctx.putImageData(img, 0, 0);
    return c;
  },

  blur(src, strength) {
    const c = Utils.createCanvas(src.width, src.height);
    const ctx = c.getContext("2d");
    ctx.filter = `blur(${Math.max(0.5, strength / 10).toFixed(1)}px)`;
    ctx.drawImage(src, 0, 0);
    return c;
  },

  // Unsharp mask: push each pixel away from its blurred surroundings.
  sharpen(src, strength) {
    const blurred = this.blur(src, 20); // 2 px radius
    const b = blurred.getContext("2d").getImageData(0, 0, src.width, src.height).data;
    const amount = strength / 35;
    return this._pixels(src, (d) => {
      for (let i = 0; i < d.length; i += 4) {
        d[i] += (d[i] - b[i]) * amount;
        d[i + 1] += (d[i + 1] - b[i + 1]) * amount;
        d[i + 2] += (d[i + 2] - b[i + 2]) * amount;
      }
    });
  },

  // How much a pixel of lightness l (0..1) belongs to a tonal range.
  rangeWeight(range, l) {
    if (range === "shadows") return Math.max(0, 1 - l * 2) ** 0.8;
    if (range === "highlights") return Math.max(0, l * 2 - 1) ** 0.8;
    return 1 - Math.abs(l * 2 - 1) ** 1.5; // midtones
  },

  dodgeBurn(src, burn, range, exposure) {
    const k = exposure / 100;
    const w = new Float32Array(256);
    for (let l = 0; l < 256; l++) w[l] = this.rangeWeight(range, l / 255) * k;
    return this._pixels(src, (d) => {
      for (let i = 0; i < d.length; i += 4) {
        const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
        const t = w[l];
        for (let c = 0; c < 3; c++) {
          d[i + c] = burn ? d[i + c] * (1 - t) : d[i + c] + (255 - d[i + c]) * t;
        }
      }
    });
  },

  // Saturation, vibrance (protects already-saturated colors) or temperature.
  sponge(src, mode, increase, flow) {
    const k = (flow / 100) * (increase ? 1 : -1);
    return this._pixels(src, (d) => {
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (mode === "temperature") {
          d[i] = r + 60 * k;
          d[i + 2] = b - 60 * k;
          d[i + 1] = g + 8 * k;
          continue;
        }
        const gray = r * 0.299 + g * 0.587 + b * 0.114;
        let f = k;
        if (mode === "vibrance") {
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const sat = max ? (max - min) / max : 0;
          f = k * (increase ? 1 - sat : 1) * 1.5;
        }
        d[i] = gray + (r - gray) * (1 + f);
        d[i + 1] = gray + (g - gray) * (1 + f);
        d[i + 2] = gray + (b - gray) * (1 + f);
      }
    });
  },
};
