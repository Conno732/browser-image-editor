"use strict";

const Utils = {
  clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; },

  uid() { return Math.random().toString(36).slice(2, 10); },

  createCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  },

  // PNG-encode a canvas without holding up the page: its pixels are copied
  // now and compressed in a worker (encode-worker.js). Resolves to a Blob.
  _enc: { worker: null, jobs: new Map(), seq: 0, broken: false },
  encodePNG(canvas) {
    const enc = this._enc;
    const direct = () => new Promise((res, rej) =>
      canvas.toBlob(b => b ? res(b) : rej(new Error("could not encode the image")), "image/png"));
    if (enc.broken || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return direct();
    if (!enc.worker) {
      try {
        enc.worker = new Worker("js/encode-worker.js");
      } catch (err) {
        enc.broken = true;
        return direct();
      }
      enc.worker.onmessage = (e) => {
        const job = enc.jobs.get(e.data.id);
        enc.jobs.delete(e.data.id);
        if (!job) return;
        if (e.data.blob) job.res(e.data.blob); else job.rej(new Error(e.data.error || "could not encode the image"));
      };
      enc.worker.onerror = () => { // couldn't load or crashed: encode on the page from now on
        enc.broken = true;
        for (const job of enc.jobs.values()) job.rej(new Error("the image encoder stopped"));
        enc.jobs.clear();
      };
    }
    return createImageBitmap(canvas).then(bitmap => new Promise((res, rej) => {
      if (enc.broken) { bitmap.close(); rej(new Error("the image encoder stopped")); return; }
      const id = ++enc.seq;
      enc.jobs.set(id, { res, rej });
      enc.worker.postMessage({ id, bitmap }, [bitmap]);
    }));
  },

  // Context options for layer bitmaps and a stroke's scratch copies, which
  // all draw into each other: keeping them the same kind avoids copying
  // between GPU and system memory. {} = GPU-backed; { willReadFrequently:
  // true } = software. The first getContext call fixes a canvas's kind.
  LAYER_OPTS: {},

  layerCanvas(w, h) {
    const c = Utils.createCanvas(w, h);
    c.getContext("2d", Utils.LAYER_OPTS);
    return c;
  },

  layerClone(src) {
    const c = Utils.layerCanvas(src.width, src.height);
    c.getContext("2d").drawImage(src, 0, 0);
    return c;
  },

  cloneCanvas(src) {
    const c = Utils.createCanvas(src.width, src.height);
    c.getContext("2d").drawImage(src, 0, 0);
    return c;
  },

  hexToRgb(hex) {
    const n = parseInt(hex.replace("#", ""), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  },

  rgbToHex(r, g, b) {
    return "#" + [r, g, b].map(v => Utils.clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
  },

  // r,g,b in 0..255 -> h in 0..360, s,l in 0..1
  rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
  },

  hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = t => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
  },

  normalizeRect(x1, y1, x2, y2) {
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.abs(x2 - x1),
      h: Math.abs(y2 - y1),
    };
  },

  intersectRect(a, b) {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const r = Math.min(a.x + a.w, b.x + b.w);
    const btm = Math.min(a.y + a.h, b.y + b.h);
    if (r - x < 1 || btm - y < 1) return null;
    return { x, y, w: r - x, h: btm - y };
  },

  roundRect(r) {
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
  },

  downloadDataURL(dataURL, filename) {
    const a = document.createElement("a");
    a.href = dataURL;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not load image")); };
      img.src = url;
    });
  },

  loadImageFromDataURL(dataURL) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not decode image"));
      img.src = dataURL;
    });
  },

  // Bounding box of non-transparent pixels, or null if the canvas is empty.
  alphaBounds(canvas) {
    const w = canvas.width, h = canvas.height;
    const d = canvas.getContext("2d").getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] === 0) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  },

  formatDate(ts) {
    return new Date(ts).toLocaleString();
  },
};
