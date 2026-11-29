"use strict";

// Brush color palette. Tools.color is always palette[active]. X cycles to
// the next color, Shift+X to the previous one. The well at the bottom of the
// toolbar opens a picker with a hue/saturation wheel, a brightness slider,
// a hex field and the palette itself. Saved in localStorage.
const Colors = {
  KEY: "pixel.palette",
  palette: ["#e04f4f", "#000000", "#ffffff"],
  active: 0,
  hsv: [0, 0, 1],  // picker state, so hue survives at zero saturation
  well: null,
  pop: null,
  _wheelV: -1,
  _wheelImg: null,

  init() {
    try {
      const saved = JSON.parse(localStorage.getItem(this.KEY) || "null");
      if (saved && Array.isArray(saved.colors) && saved.colors.length &&
          saved.colors.every(c => /^#[0-9a-f]{6}$/i.test(c))) {
        this.palette = saved.colors.slice(0, 64);
        this.active = Math.min(Math.max(0, saved.active | 0), this.palette.length - 1);
      }
    } catch (err) { /* keep defaults */ }
    Tools.color = this.palette[this.active];
    this.hsv = this.toHsv(Tools.color);
    this.buildWell();
    this.refresh();
  },

  persist() {
    try { localStorage.setItem(this.KEY, JSON.stringify({ colors: this.palette, active: this.active })); } catch (err) {}
  },

  // ---- palette operations ---------------------------------------------------------

  // Set the current color (replaces the active palette entry).
  set(hex, keepHsv) {
    hex = hex.toLowerCase();
    Tools.color = hex;
    this.palette[this.active] = hex;
    if (!keepHsv) this.hsv = this.toHsv(hex);
    this.persist();
    this.refresh();
  },

  select(i) {
    if (i < 0 || i >= this.palette.length) return;
    this.active = i;
    Tools.color = this.palette[i];
    this.hsv = this.toHsv(Tools.color);
    this.persist();
    this.refresh();
  },

  cycle(dir) {
    const n = this.palette.length;
    this.select(((this.active + dir) % n + n) % n);
    UI.setHint(`Color ${this.active + 1} of ${n}: ${Tools.color}`);
  },

  add(hex) {
    this.palette.splice(this.active + 1, 0, (hex || Tools.color).toLowerCase());
    this.select(this.active + 1);
  },

  remove(i) {
    if (this.palette.length <= 1) return;
    this.palette.splice(i, 1);
    this.select(Math.min(i, this.palette.length - 1));
  },

  // ---- color math -------------------------------------------------------------------

  toHsv(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    return [h, max ? d / max : 0, max];
  },

  toRgb(h, s, v) {
    const f = (k) => {
      const t = (k + h / 60) % 6;
      return Math.round((v - v * s * Math.max(0, Math.min(t, 4 - t, 1))) * 255);
    };
    return [f(5), f(3), f(1)];
  },

  hexOf(h, s, v) {
    return "#" + this.toRgb(h, s, v).map(x => x.toString(16).padStart(2, "0")).join("");
  },

  // ---- toolbar well -------------------------------------------------------------------

  buildWell() {
    const well = document.createElement("button");
    well.id = "color-well";
    well.title = "Colors — click to pick, X next, Shift+X previous";
    well.innerHTML = '<span class="cw-next"></span><span class="cw-cur"></span><span class="cw-count"></span>';
    well.addEventListener("click", (e) => { e.stopPropagation(); this.pop ? this.close() : this.open(); });
    document.getElementById("toolbar").appendChild(well);
    this.well = well;
  },

  refresh() {
    if (this.well) {
      const n = this.palette.length;
      this.well.querySelector(".cw-cur").style.background = Tools.color;
      this.well.querySelector(".cw-next").style.background = this.palette[(this.active + 1) % n];
      this.well.querySelector(".cw-next").style.visibility = n > 1 ? "visible" : "hidden";
      this.well.querySelector(".cw-count").textContent = n > 1 ? `${this.active + 1}/${n}` : "";
    }
    // keep any color field in the options bar in step without rebuilding it
    document.querySelectorAll("#tool-options input[type=color]").forEach(i => { i.value = Tools.color; });
    if (this.pop) this.renderPop();
  },

  // ---- picker popover ------------------------------------------------------------------

  open() {
    const pop = document.createElement("div");
    pop.id = "color-pop";
    pop.innerHTML = `
      <canvas class="cp-wheel" width="180" height="180"></canvas>
      <label class="cp-row">Brightness <input class="cp-v" type="range" min="0" max="100"></label>
      <div class="cp-row">
        <span class="cp-preview"></span>
        <input class="cp-hex" type="text" maxlength="7" spellcheck="false">
        <input class="cp-native" type="color" title="System color picker">
      </div>
      <div class="cp-title">Palette <span class="cp-help">X next · Shift+X previous</span></div>
      <div class="cp-palette"></div>
      <div class="cp-row">
        <button type="button" class="cp-add">+ Add color</button>
        <button type="button" class="cp-del">Remove</button>
      </div>`;
    document.body.appendChild(pop);
    this.pop = pop;
    const r = this.well.getBoundingClientRect();
    pop.style.left = (r.right + 8) + "px";
    pop.style.top = Math.max(8, Math.min(r.bottom - pop.offsetHeight, window.innerHeight - pop.offsetHeight - 8)) + "px";

    const wheel = pop.querySelector(".cp-wheel");
    const pick = (e) => {
      const b = wheel.getBoundingClientRect();
      const rad = b.width / 2;
      const dx = e.clientX - b.left - rad, dy = e.clientY - b.top - rad;
      this.hsv[0] = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      this.hsv[1] = Math.min(1, Math.hypot(dx, dy) / rad);
      if (this.hsv[2] < 0.05) this.hsv[2] = 1; // picking on a black wheel would do nothing
      this.set(this.hexOf(...this.hsv), true);
    };
    wheel.addEventListener("pointerdown", (e) => {
      wheel.setPointerCapture(e.pointerId);
      pick(e);
      const mv = (ev) => pick(ev);
      const up = () => { wheel.removeEventListener("pointermove", mv); wheel.removeEventListener("pointerup", up); };
      wheel.addEventListener("pointermove", mv);
      wheel.addEventListener("pointerup", up);
    });
    pop.querySelector(".cp-v").addEventListener("input", (e) => {
      this.hsv[2] = +e.target.value / 100;
      this.set(this.hexOf(...this.hsv), true);
    });
    const hex = pop.querySelector(".cp-hex");
    hex.addEventListener("input", () => {
      let v = hex.value.trim();
      if (!v.startsWith("#")) v = "#" + v;
      if (/^#[0-9a-f]{6}$/i.test(v)) this.set(v);
    });
    pop.querySelector(".cp-native").addEventListener("input", (e) => this.set(e.target.value));
    pop.querySelector(".cp-add").addEventListener("click", () => this.add());
    pop.querySelector(".cp-del").addEventListener("click", () => this.remove(this.active));
    pop.addEventListener("pointerdown", (e) => e.stopPropagation());
    this._outside = () => this.close();
    setTimeout(() => document.addEventListener("pointerdown", this._outside), 0);
    this.renderPop();
  },

  close() {
    if (!this.pop) return;
    this.pop.remove();
    this.pop = null;
    document.removeEventListener("pointerdown", this._outside);
  },

  renderPop() {
    const pop = this.pop;
    const [h, s, v] = this.hsv;
    this.drawWheel(pop.querySelector(".cp-wheel"));
    const vIn = pop.querySelector(".cp-v");
    vIn.value = Math.round(v * 100);
    vIn.style.background = `linear-gradient(to right, #000, ${this.hexOf(h, s, 1)})`;
    pop.querySelector(".cp-preview").style.background = Tools.color;
    const hex = pop.querySelector(".cp-hex");
    if (document.activeElement !== hex) hex.value = Tools.color;
    pop.querySelector(".cp-native").value = Tools.color;
    pop.querySelector(".cp-del").disabled = this.palette.length <= 1;

    const list = pop.querySelector(".cp-palette");
    list.innerHTML = "";
    this.palette.forEach((c, i) => {
      const sw = document.createElement("button");
      sw.type = "button";
      sw.className = "cp-swatch" + (i === this.active ? " active" : "");
      sw.style.background = c;
      sw.title = `${c} — right-click to remove`;
      sw.addEventListener("click", () => this.select(i));
      sw.addEventListener("contextmenu", (e) => { e.preventDefault(); this.remove(i); });
      list.appendChild(sw);
    });
  },

  // Hue around the circle, saturation outward, at the current brightness.
  drawWheel(canvas) {
    const ctx = canvas.getContext("2d");
    const size = canvas.width, rad = size / 2;
    const [h, s, v] = this.hsv;
    if (this._wheelV !== v || !this._wheelImg) {
      const img = ctx.createImageData(size, size);
      const d = img.data;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = x + 0.5 - rad, dy = y + 0.5 - rad;
          const dist = Math.hypot(dx, dy);
          const a = Math.max(0, Math.min(1, rad - dist));
          if (!a) continue;
          const [r, g, b] = this.toRgb((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, Math.min(1, dist / rad), v);
          const i = (y * size + x) * 4;
          d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a * 255;
        }
      }
      this._wheelImg = img;
      this._wheelV = v;
    }
    ctx.putImageData(this._wheelImg, 0, 0);
    const mx = rad + Math.cos(h * Math.PI / 180) * s * rad;
    const my = rad + Math.sin(h * Math.PI / 180) * s * rad;
    ctx.lineWidth = 2;
    ctx.strokeStyle = v > 0.5 ? "#000" : "#fff";
    ctx.beginPath();
    ctx.arc(mx, my, 6, 0, Math.PI * 2);
    ctx.stroke();
  },
};
