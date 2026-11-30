"use strict";

// Brush tips for the stamp-based brush and eraser. Each tip is a grayscale
// alpha mask drawn procedurally at 128 px; textured tips come in a few random
// variants so repeated dabs don't line up. A stroke stamps tinted tips into
// a buffer at the flow alpha, so overlapping dabs build up (and texture fills
// in) toward the stroke's opacity, like a real brush.
const Brushes = {
  TIPS: [
    ["round", "Round"], ["soft", "Soft round"], ["chalk", "Chalk"], ["charcoal", "Charcoal"],
    ["pencil", "Pencil"], ["spray", "Spray"], ["bristle", "Bristle"], ["square", "Square"],
    ["flat", "Thin rectangle"],
  ],
  // How each tip turns as it's stamped: randomly, along the stroke, or not.
  // Square and thin rectangle hold the Angle option (or follow the stroke).
  ROTATE: { chalk: "random", pencil: "random", spray: "random", charcoal: "direction", bristle: "direction",
    square: "fixed", flat: "fixed" },
  // Spacing each tip starts with (% of size): hairs and streaks need dense
  // dabs to read as lines, speckled tips look better spread out.
  SPACING: { round: 10, soft: 10, square: 8, chalk: 22, charcoal: 6, pencil: 12, spray: 30, bristle: 3, flat: 3 },
  S: 128,
  VARIANTS: 4,
  _masks: new Map(),
  _tinted: new Map(),

  rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },

  // Smooth random field in 0..1 with roughly `cells` blobs across the tip.
  valueNoise(rand, cells) {
    const g = [];
    for (let i = 0; i < (cells + 1) * (cells + 1); i++) g.push(rand());
    return (x, y) => {
      const fx = x * cells, fy = y * cells;
      const ix = Math.min(cells - 1, Math.floor(fx)), iy = Math.min(cells - 1, Math.floor(fy));
      const tx = fx - ix, ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const at = (i, j) => g[j * (cells + 1) + i];
      const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
      const bot = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
      return top + (bot - top) * sy;
    };
  },

  // White mask with the tip shape in alpha.
  mask(tip, variant, softness) {
    const key = `${tip}|${variant}|${tip === "round" ? Math.round(softness / 5) * 5 : 0}`;
    let c = this._masks.get(key);
    if (c) return c;
    const S = this.S, R = S / 2;
    c = Utils.createCanvas(S, S);
    const ctx = c.getContext("2d");
    const rand = this.rng(1000 * (this.TIPS.findIndex(t => t[0] === tip) + 1) + variant);

    // Per-pixel tips: alpha(x, y) with x, y in -1..1 from the center.
    const perPixel = (fn) => {
      const img = ctx.createImageData(S, S);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const a = fn((x + 0.5) / R - 1, (y + 0.5) / R - 1, (x + 0.5) / S, (y + 0.5) / S);
          const i = (y * S + x) * 4;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
          img.data[i + 3] = Math.max(0, Math.min(255, a * 255));
        }
      }
      ctx.putImageData(img, 0, 0);
    };
    const edge = (d, soft) => Math.max(0, Math.min(1, (1 - d) / soft)); // 1 inside, fading to 0 at the rim

    if (tip === "round" || tip === "soft") {
      const hardness = tip === "soft" ? 0 : 1 - softness / 100;
      const g = ctx.createRadialGradient(R, R, 0, R, R, R - 1);
      g.addColorStop(0, "#fff");
      g.addColorStop(Math.min(0.98, hardness * 0.98), "#fff");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(R, R, R - 1, 0, Math.PI * 2);
      ctx.fill();
    } else if (tip === "square") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(4, 4, S - 8, S - 8);
    } else if (tip === "flat") {
      // a thin bar across the tip, like a calligraphy nib
      ctx.fillStyle = "#fff";
      ctx.fillRect(2, R - S * 0.09, S - 4, S * 0.18);
    } else if (tip === "chalk") {
      const clumps = this.valueNoise(rand, 9), grain = this.valueNoise(rand, 40);
      perPixel((x, y, u, v) => {
        const d = Math.hypot(x, y);
        if (d >= 1) return 0;
        const n = clumps(u, v) * 0.6 + grain(u, v) * 0.4;
        return n > 0.48 ? edge(d, 0.25) * Math.min(1, (n - 0.48) * 6) : 0;
      });
    } else if (tip === "pencil") {
      const grain = this.valueNoise(rand, 56);
      perPixel((x, y, u, v) => {
        const d = Math.hypot(x, y);
        if (d >= 1) return 0;
        const n = grain(u, v);
        return edge(d, 0.35) * (n > 0.35 ? 0.35 + 0.65 * n : 0.1);
      });
    } else if (tip === "charcoal") {
      // streaks across the tip (it turns to follow the stroke), plus grain
      const grain = this.valueNoise(rand, 48);
      const rows = [];
      for (let i = 0; i < 26; i++) rows.push([rand() * 2 - 1, 0.015 + rand() * 0.05, 0.35 + rand() * 0.65]);
      perPixel((x, y, u, v) => {
        const d = Math.hypot(x * 0.8, y);
        if (d >= 1) return 0;
        let a = 0;
        for (const [cy, w, k] of rows) {
          const t = Math.abs(y - cy);
          if (t < w) a = Math.max(a, k * (1 - t / w));
        }
        return a * edge(d, 0.3) * (0.55 + 0.45 * grain(u, v));
      });
    } else if (tip === "spray") {
      ctx.fillStyle = "#fff";
      for (let i = 0; i < 420; i++) {
        // denser toward the middle
        const r = Math.sqrt(-2 * Math.log(rand() + 1e-6)) * 0.38;
        if (r >= 0.97) continue;
        const ang = rand() * Math.PI * 2;
        ctx.globalAlpha = 0.5 + rand() * 0.5;
        ctx.beginPath();
        ctx.arc(R + Math.cos(ang) * r * R, R + Math.sin(ang) * r * R, 0.7 + rand() * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (tip === "bristle") {
      // separate hairs across the width; they drag into lines along the stroke
      ctx.fillStyle = "#fff";
      for (let i = 0; i < 16; i++) {
        const y = R + (rand() * 2 - 1) * R * 0.85;
        const x = R + (rand() * 2 - 1) * R * 0.25;
        ctx.globalAlpha = 0.45 + rand() * 0.55;
        ctx.beginPath();
        ctx.arc(x, y, R * (0.05 + rand() * 0.08), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    this._masks.set(key, c);
    return c;
  },

  // The tip in a solid color, cached per color.
  tinted(tip, variant, softness, color) {
    const key = `${tip}|${variant}|${Math.round(softness / 5) * 5}|${color}`;
    let c = this._tinted.get(key);
    if (c) return c;
    if (this._tinted.size > 96) this._tinted.clear();
    c = Utils.createCanvas(this.S, this.S);
    const ctx = c.getContext("2d");
    ctx.drawImage(this.mask(tip, variant, softness), 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, this.S, this.S);
    this._tinted.set(key, c);
    return c;
  },

  variants(tip) {
    return tip === "round" || tip === "soft" || tip === "square" || tip === "flat" ? 1 : this.VARIANTS;
  },
};
