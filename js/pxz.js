"use strict";

// Minimal zip reader (stored and deflate entries) using the browser's own
// DecompressionStream, so there are no dependencies.
const Zip = {
  open(buf) {
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("not a zip file");
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const entries = [];
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("damaged zip directory");
      const nameLen = dv.getUint16(p + 28, true);
      entries.push({
        name: dec.decode(new Uint8Array(buf, p + 46, nameLen)),
        method: dv.getUint16(p + 10, true),
        size: dv.getUint32(p + 20, true),
        offset: dv.getUint32(p + 42, true),
      });
      p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    return {
      entries,
      find(name) { return entries.find(e => e.name === name); },
      async bytes(entry) {
        if (typeof entry === "string") entry = this.find(entry);
        if (!entry) throw new Error("missing file in zip");
        const o = entry.offset;
        const start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
        const raw = new Uint8Array(buf, start, entry.size);
        if (entry.method === 0) return raw.slice().buffer;
        if (entry.method !== 8) throw new Error("unsupported zip compression");
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Response(stream).arrayBuffer();
      },
    };
  },
};

// Pixlr .pxz documents: a zip holding manifest.json, thumbnail.webp, one
// image per layer and any fonts used by text layers. Converted into the
// same record shape Storage saves.
const Pxz = {
  BLENDS: new Set(["multiply", "screen", "lighter", "overlay", "darken", "lighten", "color-dodge",
    "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation",
    "color", "luminosity"]),
  MIME: { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" },
  _fonts: new Map(), // embedded font file -> loaded family name

  blendOf(mode) {
    const m = String(mode || "").toLowerCase().replace(/_/g, "-");
    return this.BLENDS.has(m) ? m : "source-over";
  },

  dataURL(bytes, type) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(new Blob([bytes], { type }));
    });
  },

  async fontFamily(zip, font) {
    const fallback = font && font.name ? `"${font.name}"` : "Arial";
    if (!font || !font.content || !zip.find(font.content)) return fallback;
    const key = font.name + "|" + font.content;
    if (!this._fonts.has(key)) {
      const family = "pxz-" + this._fonts.size;
      try {
        const face = new FontFace(family, await zip.bytes(font.content));
        await face.load();
        document.fonts.add(face);
        this._fonts.set(key, family);
      } catch (err) {
        this._fonts.set(key, null);
      }
    }
    const family = this._fonts.get(key);
    return family ? `"${family}", ${fallback}` : fallback;
  },

  // Text layers become raster layers drawn inside their box.
  async renderText(zip, layer) {
    const f = layer.format || {};
    const r = layer.rect;
    const c = Utils.createCanvas(Math.max(1, Math.ceil(r.w)), Math.max(1, Math.ceil(r.h)));
    const ctx = c.getContext("2d");
    const size = f.size || 40;
    const family = await this.fontFamily(zip, f.font);
    ctx.font = `${f.italic ? "italic " : ""}${f.bold ? "bold " : ""}${size}px ${family}`;
    if ("letterSpacing" in ctx && f.letterspace) ctx.letterSpacing = f.letterspace + "px";
    ctx.fillStyle = f.fill && f.fill.type === "color" ? f.fill.value : "#000000";
    ctx.textBaseline = "top";
    const align = f.align === "center" || f.align === "right" ? f.align : "left";
    ctx.textAlign = align;
    let text = String(layer.content == null ? "" : layer.content);
    if (f.uppercase) text = text.toUpperCase();
    const lines = text.split("\n");
    const lineH = size * 1.25 + (f.linespace || 0);
    const x = align === "center" ? c.width / 2 : align === "right" ? c.width : 0;
    const top = Math.max(0, (c.height - lineH * lines.length) / 2);
    lines.forEach((line, i) => {
      const y = top + i * lineH + (lineH - size) / 2;
      ctx.fillText(line, x, y);
      if (f.underline) {
        const w = ctx.measureText(line).width;
        const x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
        ctx.fillRect(x0, y + size * 0.95, w, Math.max(1, size / 15));
      }
    });
    return c.toDataURL("image/png");
  },

  // .pxz bytes -> storage record. Returns { record, thumb, skipped }.
  async toRecord(buf, fallbackName) {
    const zip = Zip.open(buf);
    const manifest = JSON.parse(new TextDecoder().decode(await zip.bytes("manifest.json")));
    if (!Array.isArray(manifest.stack) || !manifest.width || !manifest.height) {
      throw new Error("not a Pixlr document");
    }
    const layers = [];
    let skipped = 0;
    for (const l of manifest.stack) {
      const r = l.rect || { x: 0, y: 0, w: manifest.width, h: manifest.height };
      let data;
      if (l.type === "image" && l.content && zip.find(l.content)) {
        const ext = l.content.split(".").pop().toLowerCase();
        data = await this.dataURL(await zip.bytes(l.content), this.MIME[ext] || "image/webp");
      } else if (l.type === "text") {
        data = await this.renderText(zip, l);
      } else {
        skipped++;
        continue;
      }
      layers.push({
        name: l.name || (l.type === "text" ? "Text" : "Layer"),
        x: Math.round(r.x), y: Math.round(r.y),
        visible: l.visible !== false,
        opacity: typeof l.opacity === "number" ? l.opacity : 1,
        blend: this.blendOf(l.blendmode),
        data,
      });
    }
    if (!layers.length) throw new Error("no layers could be read");
    const thumbEntry = zip.find("thumbnail.webp");
    const record = {
      name: (manifest.name || fallbackName || "Untitled").trim() || "Untitled",
      width: Math.round(manifest.width),
      height: Math.round(manifest.height),
      active: layers.length - 1,
      updated: Date.now(),
      layers,
    };
    const thumb = thumbEntry ? await this.dataURL(await zip.bytes(thumbEntry), "image/webp") : null;
    return { record, thumb, skipped };
  },

  uniqueName(name, taken) {
    if (!taken.has(name)) return name;
    for (let i = 2; ; i++) {
      const n = `${name} (${i})`;
      if (!taken.has(n)) return n;
    }
  },

  // Import .pxz files and zips of them (Pixlr's "Backup as Zip") into the
  // gallery. Returns { imported: [names], failed: [file names], skipped }.
  async importFiles(files, onProgress) {
    const jobs = []; // { name, read() }
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".pxz")) {
        jobs.push({ name: file.name, read: () => file.arrayBuffer() });
      } else if (lower.endsWith(".zip")) {
        const outer = Zip.open(await file.arrayBuffer());
        for (const e of outer.entries) {
          if (e.name.toLowerCase().endsWith(".pxz")) {
            jobs.push({ name: e.name.split("/").pop(), read: () => outer.bytes(e) });
          }
        }
      }
    }
    const taken = await Storage.names();
    const result = { imported: [], failed: [], skipped: 0 };
    const now = Date.now();
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      if (onProgress) onProgress(i, jobs.length);
      try {
        const { record, thumb, skipped } = await this.toRecord(await job.read(), job.name.replace(/\.pxz$/i, ""));
        record.name = this.uniqueName(record.name, taken);
        record.updated = now - i; // keep the backup's order in the gallery
        taken.add(record.name);
        await Storage.putRecord(record, thumb);
        result.imported.push(record.name);
        result.skipped += skipped;
      } catch (err) {
        result.failed.push(job.name + " (" + err.message + ")");
      }
    }
    return result;
  },
};
